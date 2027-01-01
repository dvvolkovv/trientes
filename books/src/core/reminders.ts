import type { PrismaClient, Tenant } from "@prisma/client";
import { audit, type Actor } from "../audit.js";
import { INVOICE_INCLUDE, invoiceState } from "./invoices.js";
import { Dec, sum } from "./money.js";

// Напоминания должникам (слайс KX). Почты у сервиса нет и своего письма от имени
// организации он не шлёт: панель готовит письмо — печать или почтовая программа человека, —
// а отметка «отправлено» записывает, какие счета и каким уровнем напомнили. Уровень следующего
// напоминания — по прежним напоминаниям о тех же, ещё не оплаченных счетах.

export const REMINDER_LEVELS = 3;
export const LETTER_LOCALES = ["en", "ru", "de"] as const;
export type LetterLocale = (typeof LETTER_LOCALES)[number];
const iso = (d: Date) => d.toISOString().slice(0, 10);

export type DebtorInvoice = { id: string; number: number; date: string; dueDate: string; due: Dec; daysOverdue: number };
export type Debtor = {
  counterparty: { id: string; name: string; email: string | null };
  unit: string; invoices: DebtorInvoice[]; total: Dec;
  lastReminder: { level: number; date: string } | null; nextLevel: number;
};

/** Уровень следующего напоминания: на единицу выше самого высокого прежнего о тех же счетах. */
export function nextReminderLevel(openIds: readonly string[], prior: readonly { level: number; invoiceIds: string[] }[]): number {
  const open = new Set(openIds);
  const hit = prior.filter((r) => r.invoiceIds.some((id) => open.has(id)));
  const top = hit.reduce((m, r) => Math.max(m, r.level), 0);
  return Math.min(REMINDER_LEVELS, top + 1);
}

/** Должники: просроченные счета продажи по контрагенту и валюте (валюты не складываем). */
export async function readDebtors(db: PrismaClient, tenantId: string, at = iso(new Date())): Promise<Debtor[]> {
  const rows = await db.invoice.findMany({
    where: { tenantId, kind: "SALE", status: "ISSUED", isCredit: false, dueDate: { lt: new Date(at) } },
    include: { ...INVOICE_INCLUDE, counterparty: { select: { id: true, name: true, email: true, taxId: true, regNo: true, country: true } } },
    orderBy: { dueDate: "asc" },
  });
  const map = new Map<string, Debtor>();
  for (const inv of rows) {
    const st = invoiceState(inv, at);
    if (!st.overdue || !st.due || st.due.lte(0)) continue;
    const key = `${inv.counterpartyId}|${inv.unit}`;
    const d = map.get(key) ?? {
      counterparty: { id: inv.counterparty.id, name: inv.counterparty.name, email: inv.counterparty.email }, unit: inv.unit,
      invoices: [], total: new Dec(0), lastReminder: null, nextLevel: 1,
    };
    d.invoices.push({ id: inv.id, number: inv.number!, date: iso(inv.date), dueDate: iso(inv.dueDate), due: st.due, daysOverdue: st.daysOverdue });
    d.total = d.total.plus(st.due);
    map.set(key, d);
  }
  const out = [...map.values()];
  if (!out.length) return out;
  const prior = await db.invoiceReminder.findMany({ where: { tenantId, counterpartyId: { in: out.map((d) => d.counterparty.id) } }, orderBy: { createdAt: "desc" } });
  for (const d of out) {
    const mine = prior.filter((r) => r.counterpartyId === d.counterparty.id && r.unit === d.unit);
    const ids = d.invoices.map((i) => i.id);
    d.nextLevel = nextReminderLevel(ids, mine);
    const last = mine.find((r) => r.invoiceIds.some((id) => ids.includes(id)));
    d.lastReminder = last ? { level: last.level, date: iso(last.date) } : null;
  }
  return out.sort((a, b) => b.invoices[0].daysOverdue - a.invoices[0].daysOverdue);
}

export async function readDebtor(db: PrismaClient, tenantId: string, counterpartyId: string, unit: string) {
  return (await readDebtors(db, tenantId)).find((d) => d.counterparty.id === counterpartyId && d.unit === unit) ?? null;
}

export type RemindFail = { ok: false; status: number; code: string };

/** Отметить напоминание отправленным. Счета и уровень — на момент отметки, а не формы. */
export async function recordReminder(db: PrismaClient, tenant: Tenant, actor: Actor, b: { counterparty: string; unit: string; locale: string; byName: string }) {
  const locale = (LETTER_LOCALES as readonly string[]).includes(b.locale) ? b.locale : "en";
  const d = await readDebtor(db, tenant.id, b.counterparty, b.unit);
  if (!d) return { ok: false, status: 409, code: "nothing_overdue" } satisfies RemindFail;
  const row = await db.invoiceReminder.create({
    data: {
      tenantId: tenant.id, counterpartyId: d.counterparty.id, level: d.nextLevel, date: new Date(iso(new Date())),
      invoiceIds: d.invoices.map((i) => i.id), unit: d.unit, total: d.total, locale, sentBy: b.byName,
    },
  });
  await audit(db, actor, "REMINDER_SENT", tenant.id, { name: b.byName, counterparty: d.counterparty.name, level: d.nextLevel, invoices: d.invoices.length, total: d.total.toString(), unit: d.unit });
  return { ok: true as const, reminder: row };
}

// ── Письмо ─────────────────────────────────────────────────────────────────

const LETTER: Record<LetterLocale, { subject: string[]; greeting: string; body: string[]; close: string; table: [string, string, string, string]; total: string; paid: string }> = {
  en: {
    subject: ["Payment reminder", "Second payment reminder", "Final payment reminder"],
    greeting: "Dear {name},",
    body: [
      "Our records show that the invoices below are past their due date. Perhaps they slipped through — please pay the open amount at your earliest convenience.",
      "We have already reminded you of the invoices below, and they are still open. Please pay the open amount within 7 days.",
      "Despite our reminders the invoices below remain unpaid. Please pay the open amount within 7 days; otherwise we will have to take further steps.",
    ],
    close: "Kind regards,",
    table: ["Invoice", "Date", "Due", "Open"],
    total: "Total open",
    paid: "If you have paid in the meantime, please ignore this letter.",
  },
  ru: {
    subject: ["Напоминание об оплате", "Повторное напоминание об оплате", "Последнее напоминание об оплате"],
    greeting: "Здравствуйте, {name}!",
    body: [
      "По нашим данным, срок оплаты счетов ниже прошёл. Возможно, они затерялись — пожалуйста, оплатите остаток, как будет удобно.",
      "Мы уже напоминали об этих счетах, и они всё ещё не оплачены. Пожалуйста, оплатите остаток в течение 7 дней.",
      "Несмотря на напоминания, счета ниже не оплачены. Пожалуйста, оплатите остаток в течение 7 дней, иначе нам придётся принять дальнейшие меры.",
    ],
    close: "С уважением,",
    table: ["Счёт", "Дата", "Срок", "Остаток"],
    total: "Всего к оплате",
    paid: "Если вы уже оплатили, не обращайте внимания на это письмо.",
  },
  de: {
    subject: ["Zahlungserinnerung", "Zweite Zahlungserinnerung", "Letzte Mahnung"],
    greeting: "Sehr geehrte Damen und Herren,",
    body: [
      "laut unseren Unterlagen sind die folgenden Rechnungen fällig. Vielleicht sind sie untergegangen — bitte begleichen Sie den offenen Betrag zeitnah.",
      "wir haben Sie bereits an die folgenden Rechnungen erinnert, sie sind weiterhin offen. Bitte begleichen Sie den offenen Betrag innerhalb von 7 Tagen.",
      "trotz unserer Erinnerungen sind die folgenden Rechnungen unbezahlt. Bitte begleichen Sie den offenen Betrag innerhalb von 7 Tagen; andernfalls müssen wir weitere Schritte einleiten.",
    ],
    close: "Mit freundlichen Grüßen",
    table: ["Rechnung", "Datum", "Fällig", "Offen"],
    total: "Offen gesamt",
    paid: "Sollten Sie inzwischen bezahlt haben, betrachten Sie dieses Schreiben bitte als gegenstandslos.",
  },
};

/** Число, дата и знак номера — по языку письма, а не панели: письмо читает покупатель. */
const FMT: Record<LetterLocale, { group: string; dec: string; no: string; date: (y: string, m: string, d: string) => string }> = {
  en: { group: ",", dec: ".", no: "No.", date: (y, m, d) => `${d}/${m}/${y}` },
  ru: { group: "\u00a0", dec: ",", no: "№", date: (y, m, d) => `${d}.${m}.${y}` },
  de: { group: ".", dec: ",", no: "Nr.", date: (y, m, d) => `${d}.${m}.${y}` },
};
const fmtOf = (locale: string) => FMT[(LETTER_LOCALES as readonly string[]).includes(locale) ? (locale as LetterLocale) : "en"];

export function letterAmount(v: Dec, locale: string, dp: number, unit: string): string {
  const f = fmtOf(locale);
  const [int, frac] = v.toFixed(dp).split(".");
  const neg = int.startsWith("-");
  const g = (neg ? int.slice(1) : int).replace(/\B(?=(\d{3})+(?!\d))/g, f.group);
  return `${neg ? "−" : ""}${g}${frac ? f.dec + frac : ""} ${unit}`;
}
export function letterDate(iso: string, locale: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? fmtOf(locale).date(m[1], m[2], m[3]) : iso;
}
export const letterNo = (n: number, locale: string) => `${fmtOf(locale).no} ${n}`;

export type LetterParts = { subject: string; greeting: string; body: string; close: string; table: [string, string, string, string]; total: string; paid: string };

export function letterParts(level: number, locale: string, name: string): LetterParts {
  const w = LETTER[(LETTER_LOCALES as readonly string[]).includes(locale) ? (locale as LetterLocale) : "en"];
  const i = Math.max(1, Math.min(REMINDER_LEVELS, level)) - 1;
  return { subject: w.subject[i], greeting: w.greeting.replace("{name}", name), body: w.body[i], close: w.close, table: w.table, total: w.total, paid: w.paid };
}

/** Письмо простым текстом — для ссылки `mailto:` и копирования. */
export function letterText(p: LetterParts, rows: readonly { no: string; date: string; due: string; open: string }[], total: string, signer: string): string {
  const lines = rows.map((r) => `${p.table[0]} ${r.no} · ${r.date} · ${p.table[2]} ${r.due} · ${r.open}`);
  return [p.greeting, "", p.body, "", ...lines, "", `${p.total}: ${total}`, "", p.paid, "", p.close, signer].join("\n");
}

export const totalOf = (xs: readonly DebtorInvoice[]) => sum(xs.map((x) => x.due));
