/**
 * Столбцы файла номенклатуры (ТЗ WPP 12.2), слайс DU.
 *
 * Формат один в обе стороны: экспорт отдаёт ровно эти столбцы, импорт ровно их и
 * принимает. Тогда правка цен у трёхсот позиций — «выгрузил, поправил столбец, загрузил»,
 * а не триста форм; круг замыкается тестом.
 *
 * Имена английские и те же, что в выгрузке CL: один словарь на файл и на интеграцию.
 * Переведённый заголовок сделал бы разбор файла зависящим от языка кабинета.
 */
import type { ProductAttribute } from "@/lib/products/rules";

export const IMPORT_COLUMNS = [
  // Наш номер паспорта: им мы и выгружаем, поэтому он первый и он же сильнейший ключ.
  "product_slug",
  // Номер позиции Trientes (слайс JV): ключ наравне с адресом паспорта — внешняя система
  // знает товар им. `tcc` — код класса, только на выгрузку: класс задаёт рубрика, и файл
  // его не меняет (что не названо правилом, не меняется — обещание EN).
  "trientes_id",
  "tcc",
  "sku",
  "gtin",
  "name",
  "kind",
  "brand",
  "manufacturer",
  "category",
  "language",
  "description",
  "usage",
  "ingredients",
  "attributes",
  "price",
  "currency",
  "unit",
  "cashback_percent",
  "tax_percent",
  "sale_rules",
  "online_url",
  // Видимость остатка (ТЗ WPP раздел 7, слайс EX). Деньгами не являются: остаток видит
  // каждый, кто видит паспорт в кабинете, — поэтому в `PRICE_COLUMNS` их нет.
  "stock_visibility",
  "stock_low_qty",
] as const;

export type ImportColumn = (typeof IMPORT_COLUMNS)[number];

/**
 * Столбцы, которые трогают деньги. Есть хоть один — нужно право `pricing: EDIT`, и отказ
 * громкий: применить половину файла молча хуже отказа (правило BI).
 */
export const PRICE_COLUMNS: readonly ImportColumn[] = ["price", "currency", "cashback_percent", "tax_percent"];

const COLUMN_SET = new Set<string>(IMPORT_COLUMNS);

/**
 * Заголовок прощаем в написании (регистр, пробелы, дефисы, точки), но не в словах:
 * догадка «похоже на название» подставила бы чужой столбец в поле цены.
 */
export function normalizeHeader(raw: string): ImportColumn | null {
  const key = raw
    .trim()
    .toLowerCase()
    .replace(/[\s.\-]+/g, "_")
    .replace(/_+/g, "_");
  return COLUMN_SET.has(key) ? (key as ImportColumn) : null;
}

export type HeaderMap = {
  index: Partial<Record<ImportColumn, number>>;
  known: ImportColumn[];
  unknown: string[];
};

export function mapHeader(header: readonly string[]): HeaderMap {
  const index: Partial<Record<ImportColumn, number>> = {};
  const known: ImportColumn[] = [];
  const unknown: string[] = [];
  header.forEach((cell, i) => {
    const col = normalizeHeader(cell);
    if (!col) {
      if (cell.trim()) unknown.push(cell.trim());
      return;
    }
    // Повтор столбца — первый побеждает: второй «price» означал бы две цены у одной
    // строки, и выбирать между ними за продавца мы не станем.
    if (index[col] === undefined) {
      index[col] = i;
      known.push(col);
    }
  });
  return { index, known, unknown };
}

export function recordOf(row: readonly string[], map: HeaderMap): Record<ImportColumn, string> {
  const out = {} as Record<ImportColumn, string>;
  for (const col of IMPORT_COLUMNS) {
    const i = map.index[col];
    out[col] = i === undefined ? "" : (row[i] ?? "").trim();
  }
  return out;
}

/**
 * Шаблон — **только заголовок**: строка-пример при первой же загрузке стала бы паспортом
 * в общем облаке. Допустимые значения перечислены на экране рядом с кнопкой, а не внутри
 * файла.
 */
export function templateCsv(): string {
  return "﻿" + IMPORT_COLUMNS.join(",") + "\r\n";
}

/**
 * Свойства в одной ячейке. Человеку — пары `ключ=значение;ключ=значение` (единица после
 * `|`), машине — JSON, если значение несёт разделитель: подменить в значении `;` на
 * что-нибудь значило бы испортить данные продавца молча.
 */
const UNSAFE_ATTR = /[;=|"]/;

export function encodeAttributes(attrs: readonly ProductAttribute[]): string {
  if (attrs.length === 0) return "";
  const unsafe = attrs.some((a) => UNSAFE_ATTR.test(a.key) || UNSAFE_ATTR.test(a.value) || UNSAFE_ATTR.test(a.unit ?? ""));
  if (unsafe) return JSON.stringify(attrs);
  return attrs.map((a) => `${a.key}=${a.value}${a.unit ? `|${a.unit}` : ""}`).join(";");
}

/** `null` — ячейка не разбирается: молча выброшенные свойства читаются как «не указаны». */
export function decodeAttributes(cell: string): ProductAttribute[] | null {
  const text = cell.trim();
  if (!text) return [];
  if (text.startsWith("[")) {
    try {
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed)) return null;
      const out: ProductAttribute[] = [];
      for (const row of parsed) {
        if (!row || typeof row !== "object") return null;
        const r = row as Record<string, unknown>;
        if (typeof r.key !== "string" || typeof r.value !== "string") return null;
        out.push({ key: r.key.trim(), value: r.value.trim(), ...(typeof r.unit === "string" && r.unit.trim() ? { unit: r.unit.trim() } : {}) });
      }
      return out;
    } catch {
      return null;
    }
  }
  const out: ProductAttribute[] = [];
  for (const pair of text.split(";")) {
    const piece = pair.trim();
    if (!piece) continue;
    const eq = piece.indexOf("=");
    if (eq <= 0) return null;
    const key = piece.slice(0, eq).trim();
    const rest = piece.slice(eq + 1).trim();
    if (!key || !rest) return null;
    const bar = rest.indexOf("|");
    const value = bar < 0 ? rest : rest.slice(0, bar).trim();
    const unit = bar < 0 ? "" : rest.slice(bar + 1).trim();
    if (!value) return null;
    out.push(unit ? { key, value, unit } : { key, value });
  }
  return out;
}
