/**
 * Размерная сетка паспорта (ТЗ WPP 17, строка «Единицы измерения и размеры»), слайс FB.
 *
 * Сетку **заводит продавец**, а не платформа: разбор EP верен — сетки у брендов разные, и
 * общая таблица «M = US 8 = EU 38» врала бы у половины марок. Это такое же заявление о
 * вещи, как гарантия производителя (EJ), политика возврата (BN) и код HS (EP). Платформа
 * отвечает за два дела: показать таблицу покупателю и **узнать его колонку** по выбранной
 * стране.
 *
 * Колонки закреплены теми рынками, что называет ТЗ (США, ЕС, Великобритания, Япония,
 * Китай): свободные колонки сделали бы таблицу нечитаемой машиной, и колонку покупателя
 * было бы не найти. Плюс одна мерка в сантиметрах со своим названием от продавца
 * («обхват груди», «длина стопы») — единственное число таблицы, которое мы вправе
 * пересчитать в дюймы (слайс FB, `units/convert.ts`).
 */

import { isProductKind } from "@/lib/products/kinds";

export const SIZE_COLUMNS = ["us", "eu", "uk", "jp", "cn"] as const;
export type SizeColumn = (typeof SIZE_COLUMNS)[number];

export const MAX_SIZE_ROWS = 30;
const MAX_LABEL = 24;
const MAX_MEASURE_LABEL = 60;
/** Мерка в сантиметрах: больше пяти метров это опечатка, а не обхват груди. */
const MAX_MEASURE_CM = 500;

export type SizeRow = {
  /** Как напечатано на бирке: «M», «42», «One size». */
  label: string;
  us?: string;
  eu?: string;
  uk?: string;
  jp?: string;
  cn?: string;
  measureCm?: number;
};

export type SizeChart = {
  /** Название мерки словами продавца; пусто — мерок в таблице нет. */
  measureLabel?: string;
  rows: SizeRow[];
};

export type SizeChartReason = "size_chart_invalid" | "size_chart_too_many" | "size_row_empty";

/**
 * Карта «страна → колонка сетки» — в коде со штампом даты проверки (приём
 * `COUNTRY_TAX_HINTS` в DR и реестра эмбарго в EG). Страны вне карты колонку не
 * выделяют: таблица показывается как есть, и это честнее выдуманного соответствия.
 */
export const SIZE_REGION_CHECKED_ON = "2026-12-09";
export const SIZE_REGION_BY_COUNTRY: Record<string, SizeColumn> = {
  // Канада носит сетку США, Ирландия — британскую.
  US: "us",
  CA: "us",
  GB: "uk",
  IE: "uk",
  JP: "jp",
  CN: "cn",
  // Континентальная («европейская») сетка: страны ЕС плюс Швейцария и Норвегия.
  AT: "eu",
  BE: "eu",
  BG: "eu",
  CH: "eu",
  CY: "eu",
  CZ: "eu",
  DE: "eu",
  DK: "eu",
  EE: "eu",
  ES: "eu",
  FI: "eu",
  FR: "eu",
  GR: "eu",
  HR: "eu",
  HU: "eu",
  IT: "eu",
  LT: "eu",
  LU: "eu",
  LV: "eu",
  MT: "eu",
  NL: "eu",
  NO: "eu",
  PL: "eu",
  PT: "eu",
  RO: "eu",
  SE: "eu",
  SI: "eu",
  SK: "eu",
};

/** Колонка покупателя: `null` — страна не названа или её нет в карте. */
export function sizeColumnFor(country: string | null | undefined): SizeColumn | null {
  if (!country) return null;
  return SIZE_REGION_BY_COUNTRY[country.toUpperCase()] ?? null;
}

/**
 * Сетка бывает только у товара: у занятия, услуги, брони и абонемента размеров не
 * бывает, а поле, которого не бывает, — обманка (правило BI). Категорией не сужаем:
 * размеры носят не только «одежда» (перчатки лежат в «дом», спортивная форма в
 * «прочем»), а подпись поля говорит, для чего сетка.
 */
export function sizeChartApplies(kind: string): boolean {
  return isProductKind(kind) ? kind === "GOODS" : false;
}

function text(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/**
 * Разбор сетки из формы или JSONB. Строка без единого соответствия и без мерки
 * отвергается **вслух** (`size_row_empty`): она ничего не говорит, а на экране читалась
 * бы как «у этого размера соответствий нет» (приём `terms_empty` в EI).
 */
export function parseSizeChart(raw: unknown): { ok: true; value: SizeChart | null } | { ok: false; reason: SizeChartReason } {
  if (raw === null || raw === undefined || raw === "") return { ok: true, value: null };
  if (typeof raw !== "object") return { ok: false, reason: "size_chart_invalid" };
  const input = raw as Record<string, unknown>;
  const rowsRaw = Array.isArray(input.rows) ? input.rows : [];
  if (rowsRaw.length > MAX_SIZE_ROWS) return { ok: false, reason: "size_chart_too_many" };

  const measureLabel = text(input.measureLabel);
  if (measureLabel.length > MAX_MEASURE_LABEL) return { ok: false, reason: "size_chart_invalid" };

  const rows: SizeRow[] = [];
  for (const r of rowsRaw) {
    if (!r || typeof r !== "object") return { ok: false, reason: "size_chart_invalid" };
    const row = r as Record<string, unknown>;
    const label = text(row.label);
    // Пустая строка целиком — это недозаполненная форма, а не отказ: человек нажал
    // «добавить» и не стал заполнять.
    const hasAnything =
      label ||
      SIZE_COLUMNS.some((c) => text(row[c])) ||
      typeof row.measureCm === "number" ||
      text(row.measureCm);
    if (!hasAnything) continue;
    if (!label) return { ok: false, reason: "size_row_empty" };
    if (label.length > MAX_LABEL) return { ok: false, reason: "size_chart_invalid" };

    const out: SizeRow = { label };
    for (const col of SIZE_COLUMNS) {
      const v = text(row[col]);
      if (!v) continue;
      if (v.length > MAX_LABEL) return { ok: false, reason: "size_chart_invalid" };
      out[col] = v;
    }

    // Форма присылает мерку строкой, а база — числом: в JSONB лежит то, что записал этот
    // же разбор. Читать только строку значило бы терять мерку при каждом чтении из базы —
    // поймано живым прогоном (раздел сетки вышел без колонки мерок).
    const measureRaw = typeof row.measureCm === "number" ? String(row.measureCm) : text(row.measureCm);
    if (measureRaw) {
      const n = Number(measureRaw.replace(",", "."));
      if (!Number.isFinite(n) || n <= 0 || n > MAX_MEASURE_CM) return { ok: false, reason: "size_chart_invalid" };
      out.measureCm = Math.round(n * 10) / 10;
    }

    // Соответствий нет и мерки нет — строка не говорит ничего.
    if (!SIZE_COLUMNS.some((c) => out[c]) && out.measureCm === undefined) {
      return { ok: false, reason: "size_row_empty" };
    }
    rows.push(out);
  }

  if (!rows.length) return { ok: true, value: null };
  // Название мерки без единой мерки и мерка без названия законны: первое — задел, второе
  // читается подписью колонки «мерка».
  return { ok: true, value: measureLabel ? { measureLabel, rows } : { rows } };
}

/** Колонки, в которых есть хоть одно значение: пустую колонку покупателю не показываем. */
export function filledColumns(chart: SizeChart): SizeColumn[] {
  return SIZE_COLUMNS.filter((c) => chart.rows.some((r) => r[c]));
}
