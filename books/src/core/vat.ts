import type { PrismaClient, Tenant } from "@prisma/client";
import { readRules } from "../country/rules.js";
import { periodSnapshot, type RulesSnapshot } from "../country/snapshot.js";
import { Dec, sum } from "./money.js";
import { isSettlement, kindOfFiling, vatSummary, type VatCodeLine, type VatLine, type VatPeriod, type VatPeriodKind, type VatSummary } from "./vat-rules.js";

// Сводка НДС за период (слайс KS): чтение журнала. Правила — в `vat-rules.ts`.

export type VatReport = {
  period: VatPeriod;
  summary: VatSummary;
  /** Сальдо налога по книге на конец периода: к уплате минус к возмещению. */
  balanceEnd: Dec;
  /** Вид периода по правилам страны (своё значение сильнее подсказки). */
  filingKind: VatPeriodKind;
  filingDue: string | null;
  /** Счетов налога нет в плане — сводку считать не по чему. */
  noAccounts: boolean;
  /** Все месяцы периода закрыты: правила страны взяты на день закрытия (слайс LD). */
  snapshot: RulesSnapshot | null;
};

/**
 * Вид периода и срок декларации по правилам страны. Срок — текстом; у подсказки пакета
 * он написан по-английски, поэтому на другом языке показываем пояснение пакета на нём.
 */
export async function vatFiling(db: PrismaClient, tenant: Tenant, locale = "en", snap: RulesSnapshot | null = null): Promise<{ kind: VatPeriodKind; due: string | null }> {
  if (snap) {
    const d = snap.rules.vat_filing_due;
    let due = d && typeof d.value === "string" && d.value.trim() ? d.value : null;
    const note = d?.from === "pack" && locale !== "en" ? snap.dueNote?.[locale] : undefined;
    if (due && note) due = note.replace(/\.$/, "");
    return { kind: kindOfFiling(snap.rules.vat_filing_period?.value ?? null), due };
  }
  const book = await readRules(db, tenant);
  const rule = (key: string) => book.rules.find((r) => r.def.key === key);
  const d = rule("vat_filing_due");
  let due = typeof d?.effective === "string" && d.effective.trim() ? d.effective : null;
  const note = d?.from === "pack" && locale !== "en" ? d.hint?.note?.[locale] : undefined;
  if (due && note) due = note.replace(/\.$/, "");
  return { kind: kindOfFiling(rule("vat_filing_period")?.effective ?? null), due };
}

export async function readVatReport(db: PrismaClient, tenant: Tenant, period: VatPeriod, locale = "en"): Promise<VatReport> {
  const t = tenant.id;
  const snapshot = await periodSnapshot(db, t, period.from, period.to);
  const [taxAccounts, moneyAccs, transit, filing] = await Promise.all([
    db.account.findMany({ where: { tenantId: t, systemKey: { in: ["vat_output", "vat_input"] } }, select: { id: true, systemKey: true } }),
    db.moneyAccount.findMany({ where: { tenantId: t }, select: { accountId: true } }),
    db.account.findMany({ where: { tenantId: t, systemKey: "transit" }, select: { id: true } }),
    vatFiling(db, tenant, locale, snapshot),
  ]);
  const keyOf = new Map(taxAccounts.map((a) => [a.id, a.systemKey as "vat_output" | "vat_input"]));
  const money = new Set([...moneyAccs.map((m) => m.accountId), ...transit.map((a) => a.id)]);
  const from = new Date(period.from), to = new Date(period.to);
  const taxIds = [...keyOf.keys()];
  const raw = taxIds.length
    ? await db.line.findMany({
        where: { tenantId: t, accountId: { in: taxIds }, date: { gte: from, lte: to } },
        select: { entryId: true, accountId: true, side: true, baseAmount: true, taxRate: true, taxBase: true, taxCode: true },
      })
    : [];
  const entryIds = [...new Set(raw.map((l) => l.entryId))];
  const all = entryIds.length
    ? await db.line.findMany({ where: { entryId: { in: entryIds } }, select: { entryId: true, accountId: true, moneyAccountId: true } })
    : [];
  const byEntry = new Map<string, { tax: boolean; money: boolean }[]>();
  for (const l of all) {
    const arr = byEntry.get(l.entryId) ?? [];
    arr.push({ tax: keyOf.has(l.accountId), money: !!l.moneyAccountId || money.has(l.accountId) });
    byEntry.set(l.entryId, arr);
  }
  const settlement = new Set([...byEntry].filter(([, ls]) => isSettlement(ls)).map(([id]) => id));
  const lines: VatLine[] = raw.map((l) => ({
    entryId: l.entryId, key: keyOf.get(l.accountId)!, side: l.side, base: l.baseAmount, taxRate: l.taxRate, taxBase: l.taxBase, taxCode: l.taxCode,
  }));
  // Строки не налога с кодом (освобождение, поставка в ЕС): оборот без налога.
  const coded = await db.line.findMany({
    where: { tenantId: t, taxCode: { not: null }, date: { gte: from, lte: to }, ...(taxIds.length ? { accountId: { notIn: taxIds } } : {}) },
    select: { entryId: true, side: true, baseAmount: true, taxCode: true, account: { select: { type: true } } },
  });
  const codeLines: VatCodeLine[] = coded.map((l) => ({ entryId: l.entryId, code: l.taxCode!, income: l.account.type === "INCOME", side: l.side, base: l.baseAmount }));
  const summary = vatSummary(lines, settlement, codeLines);

  // Сальдо по книге на конец периода — проверка глазом: сводка считает обороты периода.
  let balanceEnd = new Dec(0);
  if (taxIds.length) {
    const g = await db.line.groupBy({
      by: ["accountId", "side"], where: { tenantId: t, accountId: { in: taxIds }, date: { lte: to } }, _sum: { baseAmount: true },
    });
    // Кредит обоих счетов увеличивает «к уплате», дебет — уменьшает: налог к возмещению
    // дебетовый, и его сальдо встаёт минусом.
    balanceEnd = sum(g.map((r) => {
      const v = r._sum.baseAmount ?? new Dec(0);
      return r.side === "C" ? v : v.negated();
    }));
  }
  return { period, summary, balanceEnd, filingKind: filing.kind, filingDue: filing.due, noAccounts: taxIds.length === 0, snapshot };
}

const sv = (d: Dec | null) => (d === null ? null : d.toString());

export function vatJson(r: VatReport) {
  const rows = (xs: VatReport["summary"]["output"]) => xs.map((x) => ({ rate: x.rate, base: sv(x.base), tax: x.tax.toString(), lines: x.lines }));
  return {
    period: r.period.key, kind: r.period.kind, from: r.period.from, to: r.period.to,
    filing_kind: r.filingKind, filing_due: r.filingDue,
    output: rows(r.summary.output), input: rows(r.summary.input),
    output_tax: r.summary.outputTax.toString(), input_tax: r.summary.inputTax.toString(), payable: r.summary.payable.toString(),
    settled: r.summary.settled.toString(), settlement_entries: r.summary.settlementEntries,
    codes: r.summary.codes.map((c) => ({ code: c.code, direction: c.direction, base: c.base.toString(), tax: c.tax.toString(), lines: c.lines })),
    uncoded_tax_lines: r.summary.uncoded,
    balance_end: r.balanceEnd.toString(),
    rules_at: r.snapshot?.takenAt ?? null,
  };
}
