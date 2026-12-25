/**
 * Массовые действия в списке товаров (слайс IS, ТЗ «Путь продавца» → «Админка товаров для
 * продавца»: «Массовые действия в списке: принять приход, выложить на полку, поменять цену,
 * поставить кэшбэк»).
 *
 * Здесь только чистые правила: что считается пачкой и как меняется цена. Записывают
 * **те же двери**, что карточка товара (`writeOffer`, `writeMovement`), — второго пути к
 * цене и остатку нет (правило BI). Пачка не обходит ни одного охранника строки: каждая
 * строка проходит свою проверку, и отказ называется по строке, а не прячется в «готово»
 * (правило BK).
 */

/** Потолок пачки: столько же, сколько строк в списке (`readCompanyProducts`, take = 100). */
export const BULK_MAX = 100;

/** Цена процентом: вниз не больше −90 % (ноль цены — не цена), вверх не больше +500 %. */
export const BULK_PERCENT_MIN = -90;
export const BULK_PERCENT_MAX = 500;

export type BulkIdsResult = { ok: true; ids: string[] } | { ok: false; reason: "empty" | "too_many" | "ids_invalid" };

/** Выбранные строки: уникальные, без мусора, не больше потолка. */
export function parseBulkIds(raw: unknown): BulkIdsResult {
  if (!Array.isArray(raw)) return { ok: false, reason: "ids_invalid" };
  const ids = [...new Set(raw)];
  if (ids.some((x) => typeof x !== "string" || !/^[a-z0-9]{8,40}$/i.test(x))) {
    return { ok: false, reason: "ids_invalid" };
  }
  if (ids.length === 0) return { ok: false, reason: "empty" };
  if (ids.length > BULK_MAX) return { ok: false, reason: "too_many" };
  return { ok: true, ids: ids as string[] };
}

export type PriceChange = { mode: "set" | "percent"; value: string };

function parseNumber(raw: string): number | null {
  const text = raw.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^[-+]?\d+(\.\d+)?$/.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/** Проверка самого изменения — до работы, чтобы отказать словами один раз, а не сто. */
export function checkPriceChange(change: PriceChange): { ok: true } | { ok: false; reason: string } {
  const n = parseNumber(change.value);
  if (n === null) return { ok: false, reason: "value_invalid" };
  if (change.mode === "percent") {
    if (n === 0) return { ok: false, reason: "value_invalid" };
    if (n < BULK_PERCENT_MIN || n > BULK_PERCENT_MAX) return { ok: false, reason: "percent_range" };
    return { ok: true };
  }
  if (n <= 0) return { ok: false, reason: "value_invalid" };
  return { ok: true };
}

/**
 * Новая цена строки. Процент считается **от нынешней цены этой строки**, а не от общей
 * базы: у каждого товара своя цена, и «поднять на 10 %» означает на 10 % для каждого.
 * Округление до цента, вниз до нуля не бывает. Нет цены у строки — процентом её не
 * поменять (`null`), а «поставить цену» работает и для неё.
 */
export function nextPrice(current: string, change: PriceChange): string | null {
  const n = parseNumber(change.value);
  if (n === null) return null;
  if (change.mode === "set") return n > 0 ? String(Math.round(n * 100) / 100) : null;
  const base = parseNumber(current);
  if (base === null || base <= 0) return null;
  const v = Math.round(base * (1 + n / 100) * 100) / 100;
  return v > 0 ? String(v) : null;
}

export type BulkRowResult = { productId: string; ok: true } | { productId: string; ok: false; reason: string };

/** Сводка пачки: сколько записано и какие строки отказали — каждая со своей причиной. */
export function summarizeBulk(rows: BulkRowResult[]) {
  const done = rows.filter((r) => r.ok).length;
  const skipped = rows.filter((r): r is Extract<BulkRowResult, { ok: false }> => !r.ok);
  return { done, skipped };
}
