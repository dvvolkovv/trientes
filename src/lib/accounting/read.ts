/**
 * Выборка для бухгалтерии (слайс HJ). Своих запросов здесь почти нет: факты читают те
 * же функции, что рисуют свои разделы, — отчётность (CL), склад (BI/HI) и криптоучёт
 * (CR). Второй способ прочесть то же число однажды разошёлся бы с экраном раздела
 * (урок BX о двух сборках одной витрины).
 */
import { prisma } from "@/lib/prisma";
import { readReportSales, REPORT_MAX_SALES } from "@/lib/reports/read";
import { readMovements } from "@/lib/warehouse/read";
import { readLedgerOps } from "@/lib/crypto-ledger/read";
import { buildJournal, type JournalMovement, type JournalSale, type JournalSummary } from "@/lib/accounting/journal";

/** Потолок документов склада за период. Усечение называется вслух (правило BK). */
export const JOURNAL_MAX_MOVEMENTS = 2000;

export async function readAccountingCurrency(companyId: string): Promise<string | null> {
  const row = await prisma.company.findUnique({ where: { id: companyId }, select: { accountingCurrency: true } });
  return row?.accountingCurrency ?? null;
}

export async function readJournal(
  companyId: string,
  opts: { from: Date; to: Date; scope?: readonly string[]; accountingCurrency: string | null },
): Promise<JournalSummary> {
  const [salesRes, movements, cryptoRes] = await Promise.all([
    readReportSales(companyId, { from: opts.from, to: opts.to, scope: opts.scope }),
    readMovements(companyId, {
      from: opts.from,
      to: opts.to,
      scope: opts.scope,
      take: JOURNAL_MAX_MOVEMENTS + 1,
    }),
    readLedgerOps(companyId, { from: opts.from, to: opts.to }),
  ]);

  const sales: JournalSale[] = salesRes.sales.map((s) => ({
    id: s.id,
    number: s.number,
    createdAt: s.createdAt,
    currency: s.currency,
    total: s.total,
    taxTotal: s.taxTotal,
    status: s.status,
    pointName: s.pointName,
    lines: s.lines.map((l) => ({
      productId: l.productId,
      name: l.name,
      qty: l.qty,
      price: l.price,
      taxAmount: l.taxAmount,
      unitCost: l.unitCost,
      costCurrency: l.costCurrency,
    })),
  }));

  const movesTruncated = movements.length > JOURNAL_MAX_MOVEMENTS;
  const moves: JournalMovement[] = movements.slice(0, JOURNAL_MAX_MOVEMENTS).map((m) => ({
    id: m.id,
    kind: m.kind,
    status: m.status,
    qty: m.qty,
    createdAt: m.createdAt,
    productId: m.productId,
    productName: m.productName,
    fromName: m.fromName,
    toName: m.toName,
    unitCost: m.unitCost,
    costCurrency: m.costCurrency,
    saleId: m.saleId,
    saleNumber: m.saleNumber,
    supplierName: m.supplierName,
    note: m.note,
  }));

  return buildJournal(
    { sales, movements: moves, cryptoOps: cryptoRes.ops },
    {
      accountingCurrency: opts.accountingCurrency,
      truncated: salesRes.truncated || movesTruncated || cryptoRes.truncated,
    },
  );
}

export { REPORT_MAX_SALES };
