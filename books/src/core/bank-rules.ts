import { createHash } from "node:crypto";
import { Dec } from "./money.js";
import type { ParsedLine } from "./bank-parse.js";

// Правила сверки банковской выписки — чистые (шаг 5, слайс KJ). Строка выписки ничего не
// проводит сама: её разносит человек (или кнопка «принять уверенные»), и разнесение идёт
// теми же дверями, что ручная оплата счёта и ручная проводка.

/**
 * Ключ строки внутри денежного счёта. Есть ссылка банка — она и есть ключ; нет — дата,
 * сумма, текст и порядковый номер одинаковых строк в файле. Так перекрывающиеся выписки
 * (вчерашняя и недельная) не заводят одну операцию дважды.
 */
export function dedupKeys(lines: ParsedLine[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const base = l.bankRef
      ? `ref|${l.bankRef}|${l.bookingDate}|${l.amount.toString()}`
      : `raw|${l.bookingDate}|${l.amount.toString()}|${l.endToEnd ?? ""}|${l.counterIban ?? ""}|${l.remittance ?? ""}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return createHash("sha256").update(`${base}|${l.bankRef ? 1 : n}`).digest("hex").slice(0, 40);
  });
}

export const fileHash = (buf: Uint8Array | string) => createHash("sha256").update(buf).digest("hex");

// ── Сопоставление со счетами ───────────────────────────────────────────────

export type OpenInvoice = {
  id: string;
  kind: "SALE" | "PURCHASE";
  number: number | null;
  supplierRef: string | null;
  counterpartyName: string;
  unit: string;
  due: Dec;
  date: string;
};

export type Candidate = { invoice: OpenInvoice; score: number; reasons: ("ref" | "amount" | "name")[] };

const norm = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const alnum = (s: string) => norm(s).replace(/[^a-z0-9а-яё]+/g, "");
/** Слова, которыми счёт называют в назначении платежа. */
const NUMBER_WORDS = "(?:inv(?:oice)?|rechnung|rech|re|rg|nr|no|n|faktura|factura|facture|fattura|счет|счёт|сч|№|#)";

/** Есть ли номер нашего счёта в тексте: «Rechnung 12», «INV-12», «№12». Голое число — нет. */
export function textHasNumber(text: string, n: number): boolean {
  const t = norm(text);
  return new RegExp(`(?:^|[^a-z0-9а-яё])${NUMBER_WORDS}[\\s.:\\-/#№]*0*${n}(?!\\d)`, "u").test(t);
}

/** Есть ли номер счёта поставщика в тексте (без пробелов, дефисов и регистра). */
export function textHasRef(text: string, ref: string): boolean {
  const r = alnum(ref);
  return r.length >= 3 && alnum(text).includes(r);
}

/** Имя контрагента в имени плательщика: хотя бы одно слово длиной от 4 знаков. */
export function nameMatches(bankName: string | null, ours: string): boolean {
  if (!bankName) return false;
  const theirs = new Set(norm(bankName).split(/[^a-z0-9а-яё]+/).filter((w) => w.length >= 4));
  return norm(ours).split(/[^a-z0-9а-яё]+/).some((w) => w.length >= 4 && !STOP.has(w) && theirs.has(w));
}
const STOP = new Set(["gmbh", "kg", "ag", "ltd", "limited", "s.r.o", "sro", "ooo", "llc", "inc", "sarl", "gesbr", "company"]);

/**
 * Кандидаты строки: приход ищет счета покупателям, списание — счета поставщиков, той же
 * валюты, с остатком долга не меньше суммы строки (переплату мы не угадываем).
 */
export function candidates(line: { amount: Dec; unit: string; remittance: string | null; counterName: string | null; endToEnd: string | null }, open: OpenInvoice[]): Candidate[] {
  const kind = line.amount.gt(0) ? "SALE" : "PURCHASE";
  const amount = line.amount.abs();
  const text = [line.remittance, line.endToEnd].filter(Boolean).join(" ");
  const out: Candidate[] = [];
  for (const inv of open) {
    if (inv.kind !== kind || inv.unit !== line.unit || inv.due.lte(0) || amount.gt(inv.due)) continue;
    const reasons: Candidate["reasons"] = [];
    if (text && ((inv.number != null && textHasNumber(text, inv.number)) || (inv.supplierRef && textHasRef(text, inv.supplierRef)))) reasons.push("ref");
    if (amount.eq(inv.due)) reasons.push("amount");
    if (nameMatches(line.counterName, inv.counterpartyName)) reasons.push("name");
    if (!reasons.length) continue;
    const score = (reasons.includes("ref") ? 3 : 0) + (reasons.includes("amount") ? 2 : 0) + (reasons.includes("name") ? 1 : 0);
    out.push({ invoice: inv, score, reasons });
  }
  return out.sort((a, b) => b.score - a.score || a.invoice.date.localeCompare(b.invoice.date));
}

/**
 * Уверенное совпадение — то, что кнопка «принять уверенные» разнесёт без человека: номер
 * счёта в назначении и полная сумма, либо полная сумма и имя плательщика, — и только
 * когда такой кандидат единственный. Остальное — подсказка, решает человек.
 */
export function sureMatch(list: Candidate[]): Candidate | null {
  const has = (c: Candidate, r: Candidate["reasons"][number]) => c.reasons.includes(r);
  // Номер счёта сильнее имени: два счёта одному покупателю на ту же сумму различает только номер.
  const byRef = list.filter((c) => has(c, "ref") && has(c, "amount"));
  if (byRef.length) return byRef.length === 1 ? byRef[0] : null;
  const byName = list.filter((c) => has(c, "name") && has(c, "amount"));
  return byName.length === 1 && list.filter((c) => has(c, "amount")).length === 1 ? byName[0] : null;
}

// ── Проводка «мимо счетов» ─────────────────────────────────────────────────

export type BankEntryLine = { moneyAccount?: string; account?: string; side: "D" | "C"; amount: string; counterparty?: string; memo?: string };

/** Приход: деньги в дебет, выбранный счёт в кредит; списание — наоборот. */
export function postLines(amount: Dec, money: string, account: string, memo: string, counterparty?: string): BankEntryLine[] {
  const a = amount.abs().toString();
  const here: BankEntryLine = { moneyAccount: money, side: amount.gt(0) ? "D" : "C", amount: a, memo };
  const there: BankEntryLine = { account, side: amount.gt(0) ? "C" : "D", amount: a, memo, ...(counterparty ? { counterparty } : {}) };
  return amount.gt(0) ? [here, there] : [there, here];
}

const MEMO: Record<"en" | "ru", string> = { en: "Bank statement", ru: "Банковская выписка" };
export function bankMemo(locale: string, line: { counterName: string | null; remittance: string | null }): string {
  const head = MEMO[locale === "ru" ? "ru" : "en"];
  const tail = [line.counterName, line.remittance].filter(Boolean).join(" · ");
  return (tail ? `${head}: ${tail}` : head).slice(0, 300);
}
