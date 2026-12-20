/**
 * Выгрузка личной бухгалтерии для налогового консультанта (слайс HM).
 *
 * Формат — тот же, что у выгрузок отчётности (CL) и журнала проводок (HJ): RFC 4180,
 * UTF-8 с BOM, **английские заголовки**. Переведённый заголовок сделал бы разбор файла
 * зависящим от языка кабинета.
 */

import { toCsv, type CsvCell } from "@/lib/reports/csv";
import type { SelfEmployedDocView, SelfEmployedExpenseView } from "@/lib/self-employed/read";

export const SELF_EMPLOYED_DOC_COLUMNS = [
  "kind",
  "number",
  "issued_at",
  "order_number",
  "customer",
  "currency",
  "total",
  "tax_percent",
  "tax_amount",
  "pay_method",
  "pay_coin",
  "pay_amount",
  "pay_rate",
  "tx_hash",
  "cancelled_at",
  "cancel_reason",
  "note",
] as const;

export const SELF_EMPLOYED_EXPENSE_COLUMNS = [
  "day",
  "category",
  "currency",
  "amount",
  "order_number",
  "has_photo",
  "note",
] as const;

export type DocCsvRow = SelfEmployedDocView & { orderNumber: number; customer: string };

export function selfEmployedDocsCsv(docs: readonly DocCsvRow[]): string {
  const rows: CsvCell[][] = [[...SELF_EMPLOYED_DOC_COLUMNS]];
  const sorted = [...docs].sort((a, b) => a.issuedAt.getTime() - b.issuedAt.getTime() || a.id.localeCompare(b.id));
  for (const doc of sorted) {
    rows.push([
      doc.kind,
      doc.number,
      doc.issuedAt.toISOString(),
      doc.orderNumber,
      doc.customer,
      doc.currency,
      doc.total,
      doc.taxPercent,
      doc.taxTotal,
      doc.payMethod,
      doc.payCoin,
      doc.payAmount,
      doc.payRate,
      doc.payTxHash,
      doc.cancelledAt ? doc.cancelledAt.toISOString() : null,
      doc.cancelReason,
      doc.note,
    ]);
  }
  return toCsv(rows);
}

export function selfEmployedExpensesCsv(expenses: readonly SelfEmployedExpenseView[]): string {
  const rows: CsvCell[][] = [[...SELF_EMPLOYED_EXPENSE_COLUMNS]];
  const sorted = [...expenses].sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id));
  for (const row of sorted) {
    rows.push([row.day, row.category, row.currency, row.amount, row.orderNumber, row.photoUrl ? "yes" : "no", row.note]);
  }
  return toCsv(rows);
}

/** Имя файла — тем же правилом, что у выгрузок отчётности, криптоучёта и журнала. */
export function selfEmployedFileName(username: string, kind: string, from: string, to: string): string {
  const slug =
    username
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "self-employed";
  return `trientes-${slug}-${kind}-${from}-${to}.csv`;
}
