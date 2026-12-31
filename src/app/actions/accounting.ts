"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { getViewerCompanyById, canEditSection } from "@/lib/business";
import { logCompanyAction } from "@/lib/company-team/journal";
import { OFFER_CURRENCIES } from "@/lib/products/offers-rules";
import { accountingEnabled } from "@/lib/accounting/gate";
import { readAccountingCurrency, readJournal } from "@/lib/accounting/read";
import { reportTimezone } from "@/lib/reports/read";
import { checkClose, checkReopenReason, monthRange, type CloseReason, type CloseSnapshot } from "@/lib/accounting/period";
import { readClosedMonths } from "@/lib/accounting/period-guard";
import { parseDatevSettings, type DatevSettingsReason } from "@/lib/accounting/datev";
import type { LedgerAccount } from "@/lib/accounting/accounts";
import {
  parseLedgerExportSettings,
  isLedgerExportTarget,
  readLedgerExportSettings,
  type LedgerExportReason,
} from "@/lib/accounting/ledger-export";

/**
 * Настройки бухгалтерии: валюта учёта (HJ) и закрытие месяца (HO).
 *
 * Право — **`tax`** (слайс HO): валюту учёта и закрытие периода ТЗ отдаёт налоговому
 * консультанту, а `reports` — это чтение и вынос цифр, то есть другое действие. Журнал,
 * документы и выгрузка остаются под `reports`. Калитка спрашивается **в самом действии**,
 * а не только на экране: серверное действие вызывается прямым запросом (дыра BA).
 */
async function gate(companyId: string) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return { userId: null, company: null };
  const { company, permissions } = await getViewerCompanyById(companyId);
  if (!company || company.suspendedAt || company.deletedAt) return { userId, company: null };
  if (!canEditSection(permissions, "tax")) return { userId, company: null };
  // Та же калитка, что у экрана и у выгрузки: настройка учёта у предприятия без модуля
  // бухгалтерии ничего не значит.
  if (!accountingEnabled(company)) return { userId, company: null };
  return { userId, company };
}

export type AccountingCurrencyReason = "unauth" | "forbidden" | "currency_invalid";

/**
 * Пустая строка снимает валюту учёта, а не пишет пустое значение (приём BD): «не
 * названа» — законное состояние, при котором итогов журнала нет, а документы видны.
 */
export async function setAccountingCurrency(input: {
  companyId: string;
  currency: string;
}): Promise<{ ok: true; currency: string | null } | { ok: false; reason: AccountingCurrencyReason }> {
  const g = await gate(input.companyId);
  if (!g.userId) return { ok: false, reason: "unauth" };
  if (!g.company) return { ok: false, reason: "forbidden" };

  const raw = input.currency.trim().toUpperCase();
  const currency = raw === "" ? null : raw;
  if (currency && !(OFFER_CURRENCIES as readonly string[]).includes(currency)) {
    return { ok: false, reason: "currency_invalid" };
  }

  await prisma.company.update({ where: { id: g.company.id }, data: { accountingCurrency: currency } });
  await logCompanyAction({
    companyId: g.company.id,
    actorUserId: g.userId,
    action: "ACCOUNTING_CURRENCY_SET",
    subject: currency ?? "—",
    meta: { currency },
  });

  revalidatePath(`/cabinet/companies/${g.company.id}/accounting`);
  return { ok: true, currency };
}

/**
 * Закрыть месяц (ТЗ этапа 4: «налоговые настройки и закрытие периода: редактирование»).
 *
 * Закрытие не замораживает числа — оно запрещает менять факты, из которых они считаются
 * (разбор спеки, раздел 3). Снимок итогов пишется затем, чтобы потом было видно, с чем
 * работал консультант; пересчёт при показе главнее, и расхождение называется числом.
 */
export async function closeAccountingPeriod(input: {
  companyId: string;
  month: string;
  note?: string;
}): Promise<{ ok: true; month: string } | { ok: false; reason: CloseReason }> {
  const g = await gate(input.companyId);
  if (!g.userId) return { ok: false, reason: "unauth" };
  if (!g.company) return { ok: false, reason: "forbidden" };

  const [{ tz }, accountingCurrency, closed] = await Promise.all([
    reportTimezone(g.company.id),
    readAccountingCurrency(g.company.id),
    readClosedMonths(g.company.id),
  ]);

  const checked = checkClose({
    month: input.month,
    note: input.note,
    accountingCurrency,
    closed,
    now: new Date(),
    tz,
  });
  if (!checked.ok) return { ok: false, reason: checked.reason };
  // Валюта проверена выше: `currency_required` не даёт сюда дойти без неё.
  const currency = accountingCurrency as string;

  const { from, to } = monthRange(checked.month, tz);
  const journal = await readJournal(g.company.id, { from, to, accountingCurrency: currency });
  const snapshot: CloseSnapshot = {
    currency,
    // `totals` пусто только без валюты учёта, а её отсутствие отсекает `checkClose`.
    accounts: (journal.totals ?? []).map((t) => ({ account: t.account, debit: t.debit, credit: t.credit })),
    docs: journal.docs.length,
  };

  // Строка у месяца одна (`@@unique`), и закрытие **перезаписывает** открытую обратно:
  // живой прогон показал, что иначе месяц, однажды открытый, закрыть больше нельзя вовсе
  // — а это ровно тот путь, ради которого открытие и заведено (открыли, поправили,
  // закрыли). История закрытий и открытий при этом не теряется: её ведёт журнал
  // предприятия, а строка отвечает на вопрос «закрыт ли сейчас и чем» (приём AQ).
  try {
    await prisma.accountingPeriodClose.upsert({
      where: { companyId_month: { companyId: g.company.id, month: checked.month } },
      create: {
        companyId: g.company.id,
        month: checked.month,
        closedById: g.userId,
        note: checked.note,
        currency,
        snapshot: snapshot as unknown as object,
      },
      update: {
        closedAt: new Date(),
        closedById: g.userId,
        note: checked.note,
        currency,
        snapshot: snapshot as unknown as object,
        reopenedAt: null,
        reopenedById: null,
        reopenReason: null,
      },
    });
  } catch {
    // Гонку двух одновременных нажатий снимает та же уникальность: второй слышит это
    // словами, а не пишет вторую строку.
    return { ok: false, reason: "already_closed" };
  }

  await logCompanyAction({
    companyId: g.company.id,
    actorUserId: g.userId,
    action: "ACCOUNTING_PERIOD_CLOSED",
    subject: checked.month,
    meta: { currency, docs: snapshot.docs },
  });
  revalidatePath(`/cabinet/companies/${g.company.id}/accounting`);
  return { ok: true, month: checked.month };
}

/**
 * Открыть месяц обратно. Закрытие — заявление консультанта, а не кара: ошиблись —
 * открывают с причиной, строка остаётся (прецеденты BC, BV, DF «платформа ничего не
 * стирает»). Причину читает тот, кто закрывал, поэтому она обязательна.
 */
export async function reopenAccountingPeriod(input: {
  companyId: string;
  month: string;
  reason: string;
}): Promise<{ ok: true; month: string } | { ok: false; reason: CloseReason }> {
  const g = await gate(input.companyId);
  if (!g.userId) return { ok: false, reason: "unauth" };
  if (!g.company) return { ok: false, reason: "forbidden" };

  const checkedReason = checkReopenReason(input.reason);
  if (!checkedReason.ok) return { ok: false, reason: "reason_required" };

  const row = await prisma.accountingPeriodClose.findFirst({
    where: { companyId: g.company.id, month: input.month, reopenedAt: null },
    select: { id: true, month: true },
  });
  if (!row) return { ok: false, reason: "not_found" };

  // Условный `updateMany` по `reopenedAt: null` — два одновременных нажатия не запишут
  // две причины в одну строку.
  const done = await prisma.accountingPeriodClose.updateMany({
    where: { id: row.id, reopenedAt: null },
    data: { reopenedAt: new Date(), reopenedById: g.userId, reopenReason: checkedReason.reason },
  });
  if (done.count === 0) return { ok: false, reason: "not_found" };

  await logCompanyAction({
    companyId: g.company.id,
    actorUserId: g.userId,
    action: "ACCOUNTING_PERIOD_REOPENED",
    subject: row.month,
    meta: { reason: checkedReason.reason },
  });
  revalidatePath(`/cabinet/companies/${g.company.id}/accounting`);
  return { ok: true, month: row.month };
}

/**
 * Реквизиты выгрузки в DATEV (слайс JZ). Право — `tax`, как валюта учёта: номер
 * консультанта и план счетов — утверждение о фирме у её консультанта. Пустая форма
 * («очистить») снимает настройки целиком: выгрузки в DATEV тогда нет.
 */
export async function saveDatevSettings(input: {
  companyId: string;
  clear?: boolean;
  chart?: string;
  advisor?: string;
  client?: string;
  fiscalStartMonth?: string;
  accounts?: Record<string, string>;
}): Promise<
  | { ok: true }
  | { ok: false; reason: "unauth" | "forbidden" | DatevSettingsReason; account?: LedgerAccount }
> {
  const g = await gate(input.companyId);
  if (!g.userId) return { ok: false, reason: "unauth" };
  if (!g.company) return { ok: false, reason: "forbidden" };

  if (input.clear) {
    await prisma.company.update({ where: { id: g.company.id }, data: { datevSettings: Prisma.DbNull } });
    await logCompanyAction({
      companyId: g.company.id,
      actorUserId: g.userId,
      action: "DATEV_SETTINGS_SET",
      subject: "—",
      meta: { cleared: true },
    });
    revalidatePath(`/cabinet/companies/${g.company.id}/accounting`);
    return { ok: true };
  }

  const parsed = parseDatevSettings({
    chart: input.chart,
    advisor: input.advisor,
    client: input.client,
    fiscalStartMonth: input.fiscalStartMonth,
    accounts: input.accounts,
  });
  if (!parsed.ok) return { ok: false, reason: parsed.reason, account: parsed.account };

  await prisma.company.update({ where: { id: g.company.id }, data: { datevSettings: parsed.value as unknown as Prisma.InputJsonValue } });
  await logCompanyAction({
    companyId: g.company.id,
    actorUserId: g.userId,
    action: "DATEV_SETTINGS_SET",
    subject: `${parsed.value.advisor}/${parsed.value.client}`,
    meta: { chart: parsed.value.chart, accounts: Object.keys(parsed.value.accounts).length },
  });
  revalidatePath(`/cabinet/companies/${g.company.id}/accounting`);
  return { ok: true };
}

/**
 * Соответствие счетов для Xero и QuickBooks Online (слайс KA). Право — `tax`, как у
 * DATEV: план счетов — утверждение о фирме у её бухгалтера. Цели хранятся рядом, правка
 * одной не трогает другую; «очистить» снимает только свою.
 */
export async function saveLedgerExportSettings(input: {
  companyId: string;
  target: string;
  clear?: boolean;
  dateFormat?: string;
  taxRate?: string;
  accounts?: Record<string, string>;
}): Promise<
  | { ok: true }
  | { ok: false; reason: "unauth" | "forbidden" | LedgerExportReason; account?: LedgerAccount }
> {
  const g = await gate(input.companyId);
  if (!g.userId) return { ok: false, reason: "unauth" };
  if (!g.company) return { ok: false, reason: "forbidden" };
  if (!isLedgerExportTarget(input.target)) return { ok: false, reason: "target_invalid" };
  const target = input.target;

  const row = await prisma.company.findUnique({ where: { id: g.company.id }, select: { ledgerExportSettings: true } });
  const all = readLedgerExportSettings(row?.ledgerExportSettings ?? null);

  if (input.clear) {
    delete all[target];
  } else {
    const parsed = parseLedgerExportSettings(target, {
      accounts: input.accounts,
      dateFormat: input.dateFormat,
      taxRate: input.taxRate,
    });
    if (!parsed.ok) return { ok: false, reason: parsed.reason, account: parsed.account };
    all[target] = parsed.value;
  }

  await prisma.company.update({
    where: { id: g.company.id },
    data: {
      ledgerExportSettings: Object.keys(all).length ? (all as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
    },
  });
  await logCompanyAction({
    companyId: g.company.id,
    actorUserId: g.userId,
    action: "LEDGER_EXPORT_SETTINGS_SET",
    subject: target === "xero" ? "Xero" : "QuickBooks",
    meta: input.clear ? { target, cleared: true } : { target, accounts: Object.keys(all[target]?.accounts ?? {}).length },
  });
  revalidatePath(`/cabinet/companies/${g.company.id}/accounting`);
  return { ok: true };
}

export type BooksConnectReason = "unauth" | "forbidden" | "not_configured" | "service_error";

/**
 * Подключить Trientes Books (слайс KG). Право то же, что у валюты учёта (`tax: EDIT`):
 * это решение о том, где предприятие ведёт учёт. Перенос журнала запускается сразу, не
 * дожидаясь часового прогона, — иначе человек открыл бы пустой учёт и решил, что он не
 * работает. Сбой переноса подключение не отменяет: прогон воркера повторит.
 */
export async function connectTrientesBooks(input: {
  companyId: string;
  locale: string;
}): Promise<{ ok: true } | { ok: false; reason: BooksConnectReason }> {
  const g = await gate(input.companyId);
  if (!g.userId) return { ok: false, reason: "unauth" };
  if (!g.company) return { ok: false, reason: "forbidden" };
  const { connectCompanyToBooks } = await import("@/lib/books/connect");
  const r = await connectCompanyToBooks(g.company.id, input.locale);
  if (!r.ok) {
    if (r.reason === "service_error") console.error("[books] connect failed", g.company.id, r.detail);
    return { ok: false, reason: r.reason === "not_configured" ? "not_configured" : "service_error" };
  }
  if (r.created) {
    await logCompanyAction({
      companyId: g.company.id,
      actorUserId: g.userId,
      action: "BOOKS_CONNECTED",
      subject: "Trientes Books",
      meta: { tenantId: r.tenantId },
    });
  }
  const { syncCompanyToBooks } = await import("@/lib/books/sync");
  try {
    await syncCompanyToBooks(g.company.id);
  } catch (e) {
    console.error("[books] first sync failed", g.company.id, (e as Error).message);
  }
  revalidatePath(`/cabinet/companies/${g.company.id}/accounting`);
  return { ok: true };
}
