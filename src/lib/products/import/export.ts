/**
 * Обратная выгрузка номенклатуры (ТЗ WPP 12.2), слайс DU.
 *
 * Формат один в обе стороны: отдаём ровно те столбцы, что принимает импорт. Тогда правка
 * цен у трёхсот позиций — «выгрузил, поправил столбец, загрузил», а не триста форм; круг
 * замыкается тестом (`exportRow` → `readRow`).
 *
 * Записывает файл тот же модуль, которым сделана выгрузка для консультанта (`toCsv`,
 * слайс CL): UTF-8 с BOM и кавычки по RFC 4180 — иначе Excel ломает кириллицу.
 */
import { formatTcc, formatTrientesNo } from "@/lib/classification/tcc";
import { toCsv, type CsvCell } from "@/lib/reports/csv";
import type { ProductAttribute } from "@/lib/products/rules";
import { IMPORT_COLUMNS, encodeAttributes, type ImportColumn } from "@/lib/products/import/columns";

export type ExportSource = {
  slug: string;
  gtin: string | null;
  name: string;
  kind: string;
  brand: string | null;
  manufacturerName: string | null;
  /** Номер позиции и код класса Trientes (слайс JV); в загрузке `tcc` не читается. */
  trientesNo?: number | null;
  tcc?: string | null;
  category: string;
  language: string;
  description: string;
  usage: string | null;
  ingredients: string | null;
  attributes: readonly ProductAttribute[];
  offer: {
    sku: string | null;
    price: string;
    currency: string;
    unit: string;
    cashbackPercent: string | null;
    taxPercent: string | null;
    saleRules: string | null;
    onlineUrl: string | null;
    /** Видимость остатка и порог «мало» (слайс EX): формат один в обе стороны. */
    stockVisibility: string;
    stockLowQty: string | null;
  } | null;
};

export type ExportOptions = {
  /**
   * Видит ли выгружающий цены. Нет права `pricing` — столбцы цены пустые, и под кнопкой
   * это сказано словами: файл с нулями читался бы как «товар бесплатный».
   */
  prices: boolean;
};

export function exportRow(src: ExportSource, opts: ExportOptions): Record<ImportColumn, string> {
  const offer = src.offer;
  const money = opts.prices ? offer : null;
  return {
    product_slug: src.slug,
    trientes_id: src.trientesNo ? formatTrientesNo(src.trientesNo) : "",
    tcc: src.tcc ? formatTcc(src.tcc) : "",
    // Артикул — свойство предложения, а не вещи: у двух продавцов он разный (слайс DU).
    sku: offer?.sku ?? "",
    gtin: src.gtin ?? "",
    name: src.name,
    kind: src.kind,
    brand: src.brand ?? "",
    manufacturer: src.manufacturerName ?? "",
    category: src.category,
    language: src.language,
    description: src.description,
    usage: src.usage ?? "",
    ingredients: src.ingredients ?? "",
    attributes: encodeAttributes(src.attributes),
    price: money?.price ?? "",
    currency: money?.currency ?? "",
    // Единица цены — не деньги: её видит каждый, кто видит паспорт в кабинете.
    unit: offer?.unit ?? "",
    cashback_percent: money?.cashbackPercent ?? "",
    tax_percent: money?.taxPercent ?? "",
    sale_rules: offer?.saleRules ?? "",
    online_url: offer?.onlineUrl ?? "",
    // Видимость остатка — не деньги: её видит каждый, кто видит паспорт в кабинете.
    stock_visibility: offer?.stockVisibility ?? "",
    stock_low_qty: offer?.stockLowQty ?? "",
  };
}

export function catalogCsv(rows: readonly ExportSource[], opts: ExportOptions): string {
  const table: CsvCell[][] = [[...IMPORT_COLUMNS]];
  for (const row of rows) {
    const rec = exportRow(row, opts);
    table.push(IMPORT_COLUMNS.map((c) => rec[c]));
  }
  return toCsv(table);
}
