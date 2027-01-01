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
import { readDatevSettings, type DatevSettings } from "@/lib/accounting/datev";
import { readLedgerExportSettings, type LedgerExportAll } from "@/lib/accounting/ledger-export";
import { buildJournal, type JournalMovement, type JournalSale, type JournalSummary } from "@/lib/accounting/journal";

/** Потолок документов склада за период. Усечение называется вслух (правило BK). */
export const JOURNAL_MAX_MOVEMENTS = 2000;

export async function readAccountingCurrency(companyId: string): Promise<string | null> {
  const row = await prisma.company.findUnique({ where: { id: companyId }, select: { accountingCurrency: true } });
  return row?.accountingCurrency ?? null;
}

/** Реквизиты DATEV (слайс JZ); негодная запись — «настроек нет». */
export async function readCompanyDatevSettings(companyId: string): Promise<DatevSettings | null> {
  const row = await prisma.company.findUnique({ where: { id: companyId }, select: { datevSettings: true } });
  return readDatevSettings(row?.datevSettings ?? null);
}

/** Соответствие счетов для Xero и QuickBooks (слайс KA); негодная запись цели — «нет». */
export async function readCompanyLedgerExportSettings(companyId: string): Promise<LedgerExportAll> {
  const row = await prisma.company.findUnique({ where: { id: companyId }, select: { ledgerExportSettings: true } });
  return readLedgerExportSettings(row?.ledgerExportSettings ?? null);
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

  // Подарочные сертификаты (слайс IU): погашенное чеками и выпуски с отменами периода.
  const saleIds = salesRes.sales.map((s) => s.id);
  const [redemptions, certificates] = await Promise.all([
    saleIds.length
      ? prisma.giftCertificateRedemption.findMany({
          where: { saleId: { in: saleIds } },
          select: { saleId: true, amount: true },
        })
      : Promise.resolve([]),
    prisma.giftCertificate.findMany({
      where: {
        companyId,
        OR: [
          { createdAt: { gte: opts.from, lt: opts.to } },
          { cancelledAt: { gte: opts.from, lt: opts.to } },
        ],
      },
      take: 2000,
      select: {
        id: true,
        number: true,
        createdAt: true,
        currency: true,
        amount: true,
        cancelledAt: true,
        cancelledBalance: true,
      },
    }),
  ]);
  const redeemed = new Map(redemptions.map((r) => [r.saleId, Number(r.amount)]));

  const sales: JournalSale[] = salesRes.sales.map((s) => ({
    certificateAmount: redeemed.get(s.id) ?? 0,
    id: s.id,
    number: s.number,
    createdAt: s.createdAt,
    currency: s.currency,
    total: s.total,
    taxTotal: s.taxTotal,
    status: s.status,
    pointName: s.pointName,
    pointId: s.pointId,
    lines: s.lines.map((l) => ({
      productId: l.productId,
      name: l.name,
      qty: l.qty,
      price: l.price,
      taxPercent: l.taxPercent ?? null,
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
    writeOff: m.writeOff,
  }));

  return buildJournal(
    {
      sales,
      movements: moves,
      cryptoOps: cryptoRes.ops,
      certificates: certificates.map((c) => ({
        id: c.id,
        number: c.number,
        createdAt: c.createdAt,
        currency: c.currency,
        amount: Number(c.amount),
        cancelledAt: c.cancelledAt,
        cancelledBalance: c.cancelledBalance === null ? null : Number(c.cancelledBalance),
      })),
    },
    {
      from: opts.from,
      to: opts.to,
      accountingCurrency: opts.accountingCurrency,
      truncated: salesRes.truncated || movesTruncated || cryptoRes.truncated,
    },
  );
}

export { REPORT_MAX_SALES };

/** Реквизиты фирмы для SAF-T (слайс KB): одно чтение на экран и маршрут. */
export async function readSaftCompany(companyId: string): Promise<import("@/lib/accounting/saft").SaftCompany> {
  const row = await prisma.company.findUnique({
    where: { id: companyId },
    select: {
      displayName: true,
      legalName: true,
      registrationNumber: true,
      taxNumber: true,
      countryCode: true,
      city: true,
      street: true,
      houseNumber: true,
      postalCode: true,
    },
  });
  return {
    name: row?.displayName ?? "",
    legalName: row?.legalName ?? "",
    registrationNumber: row?.registrationNumber ?? null,
    taxNumber: row?.taxNumber ?? null,
    countryCode: row?.countryCode ?? null,
    city: row?.city ?? null,
    street: [row?.street, row?.houseNumber].filter(Boolean).join(" ") || null,
    postalCode: row?.postalCode ?? null,
  };
}
