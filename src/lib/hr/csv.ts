/**
 * Выгрузка табеля для налогового консультанта (слайс HL; ТЗ просит «табель и начисления»
 * в выгрузке из базовой бухгалтерии).
 *
 * Формат — тот же, что у отчётности CL и журнала проводок HJ: RFC 4180, UTF-8 с BOM,
 * **английские заголовки** — переведённый заголовок сделал бы разбор файла зависящим от
 * языка кабинета.
 *
 * Одна строка — один факт табеля, плюс по одной итоговой строке на человека: иначе
 * консультанту пришлось бы складывать часы самому, а наш итог и его сумма разошлись бы в
 * правиле «длительность есть не у всякого факта».
 */
import { toCsv, type CsvCell } from "@/lib/reports/csv";
import type { TimesheetView } from "./read";

export const TIMESHEET_COLUMNS = [
  "person",
  "username",
  "position",
  "contract_no",
  "row_kind",
  "day",
  "source",
  "minutes",
  "label",
  "note",
  "work_days",
  "work_minutes",
  "facts_without_duration",
  "sales_total",
  "rate_amount",
  "rate_currency",
  "rate_unit",
  "accrual_amount",
  "accrual_currency",
  "accrual_blocker",
] as const;

export function timesheetCsv(view: TimesheetView): string {
  const rows: CsvCell[][] = [[...TIMESHEET_COLUMNS]];

  for (const person of view.people) {
    const who: CsvCell[] = [
      person.name ?? "",
      person.username ? `@${person.username}` : "",
      person.position ?? "",
      person.contractNumber ?? "",
    ];

    for (const fact of person.facts) {
      rows.push([
        ...who,
        "fact",
        fact.day,
        fact.source,
        fact.minutes ?? "",
        fact.source === "manual" ? "" : fact.label,
        fact.note ?? "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
      ]);
    }

    rows.push([
      ...who,
      "total",
      view.month,
      "",
      "",
      "",
      "",
      person.totals.workDays,
      person.totals.minutes,
      person.totals.factsWithoutDuration,
      person.totals.salesTotal || "",
      person.rateAmount ?? "",
      person.rateCurrency ?? "",
      person.rateUnit ?? "",
      person.accrual.amount ?? "",
      person.accrual.currency ?? "",
      person.accrual.blocker ?? "",
    ]);
  }

  return toCsv(rows);
}

export function timesheetFileName(company: string, month: string): string {
  const slug = company
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return `trientes-${slug || "company"}-timesheet-${month}.csv`;
}
