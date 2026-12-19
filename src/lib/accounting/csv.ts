/**
 * Выгрузка журнала проводок для налогового консультанта (слайс HJ).
 *
 * Формат — тот же, что у выгрузок отчётности (CL): RFC 4180, UTF-8 с BOM, английские
 * заголовки. Переведённый заголовок сделал бы разбор файла зависящим от языка кабинета.
 *
 * **Одна строка — одна проводка.** Документ без проводок всё равно попадает в файл одной
 * строкой с пустыми счетами и названной причиной: молча пропустить его значило бы
 * сказать, что факта не было (правило BK).
 */
import { toCsv, type CsvCell } from "@/lib/reports/csv";
import { zonedDayKey } from "@/lib/reports/period";
import type { JournalSummary } from "@/lib/accounting/journal";

export const JOURNAL_COLUMNS = [
  "doc_kind",
  "doc_number",
  "at",
  "local_day",
  "party",
  "product",
  "sale_number",
  "tx_hash",
  "doc_currency",
  "doc_amount",
  "debit_account",
  "credit_account",
  "amount",
  "currency",
  "reason",
  "notes",
] as const;

export function journalCsv(journal: JournalSummary, tz: string): string {
  const rows: CsvCell[][] = [[...JOURNAL_COLUMNS]];
  // Файл читают сверху вниз по времени: порядок обратен экрану, где новое выше.
  const docs = [...journal.docs].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
  for (const doc of docs) {
    const head: CsvCell[] = [
      doc.kind,
      doc.number,
      doc.at.toISOString(),
      zonedDayKey(doc.at, tz),
      doc.party,
      doc.ref.productName ?? null,
      doc.ref.saleNumber ?? null,
      doc.ref.txHash ?? null,
      doc.currency,
      doc.amount,
    ];
    if (doc.postings.length === 0) {
      rows.push([...head, null, null, null, null, null, doc.gaps.join(" ")]);
      continue;
    }
    for (const posting of doc.postings) {
      rows.push([
        ...head,
        posting.debit,
        posting.credit,
        posting.amount,
        posting.currency,
        posting.reason,
        doc.gaps.join(" "),
      ]);
    }
  }
  return toCsv(rows);
}

/** Имя файла — тем же правилом, что у выгрузок отчётности и криптоучёта. */
export function journalFileName(companyName: string, fromDay: string, toDay: string): string {
  const slug =
    companyName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "company";
  return `trientes-${slug}-journal-${fromDay}-${toDay}.csv`;
}
