/**
 * Что покупатель видит про остаток — ТЗ WPP раздел 7, строка «Видимость»: «публично
 * точное число, «в наличии / мало / нет» или скрыто». Спека
 * `docs/superpowers/specs/2026-12-09-wpp-stock-visibility-design.md` (слайс EX).
 *
 * Правило чистое и одно на все места показа: раздел «Где взять», витрина предприятия,
 * блок цены карточки покупателя, «где есть рядом», публичное API и schema.org. Вторая
 * копия разошлась бы с первой — болезнь, которой уже болел список локалей (уборка AU).
 *
 * Видимость — **показ, а не калитка**: кассу (там продавец видит число всегда), фильтр
 * карты `?product=` и сверку остатков она не меняет.
 */

export const STOCK_VISIBILITIES = ["BANDS", "EXACT", "HIDDEN"] as const;
export type StockVisibility = (typeof STOCK_VISIBILITIES)[number];

/** Порог «мало» в единицах предложения. Выше — опечатка, а не склад. */
export const STOCK_LOW_MAX = 1_000_000;

export type StockViewInput = {
  visibility: StockVisibility;
  /** Порог «мало». `null` — полосы «мало» нет вовсе (правило BD), а не «мало это пять». */
  lowQty: number | null;
  /** Остаток. `null` — не считали (место без строки баланса). */
  qty: number | null;
  /**
   * Наличие у позиции не считается вовсе — услуга, занятие, абонемент, лицензия
   * (`isServiceUnit`, BC). Это **не** «скрыто»: занятие по записи кончиться на складе
   * не может, и наружу эти два состояния уходят по-разному.
   */
  service: boolean;
};

export type StockView =
  /** Наличия нет по построению: услуга. */
  | { kind: "none" }
  /** Продавец не раскрывает. На экране — своя строка, а не молчание (разбор BN). */
  | { kind: "hidden" }
  /** Точное число со слов продавца. */
  | { kind: "exact"; qty: number }
  /** Полоса: есть / мало / нет. */
  | { kind: "band"; band: "in" | "low" | "out" };

/**
 * Один взгляд на остаток. Порядок проверок — порядок их силы: «не считается» старше
 * «скрыто», «скрыто» старше нуля, а отрицательное число товаром не считается никогда —
 * минус это след незаписанного прихода (правило `availabilityOf` в BC), и показывать
 * его числом нельзя.
 */
export function stockView(input: StockViewInput): StockView {
  if (input.service) return { kind: "none" };
  if (input.visibility === "HIDDEN") return { kind: "hidden" };
  const qty = input.qty ?? 0;
  if (qty <= 0) return { kind: "band", band: "out" };
  if (input.visibility === "EXACT") return { kind: "exact", qty };
  if (input.lowQty !== null && qty <= input.lowQty) return { kind: "band", band: "low" };
  return { kind: "band", band: "in" };
}

export type StockVisibilityReason = "stock_visibility_invalid" | "stock_low_invalid";

export type StockVisibilityValue = { visibility: StockVisibility; lowQty: number | null };

/**
 * Разбор ввода. Пустой уровень — умолчание `BANDS` (так жили все предложения до слайса).
 * Порог, названный при `EXACT` или `HIDDEN`, **сохраняется**: продавец переключит уровень
 * обратно, и его число не должно пропадать по пути.
 */
export function parseStockVisibility(
  visibility: string | null | undefined,
  lowQty: string | null | undefined,
): { ok: true; value: StockVisibilityValue } | { ok: false; reason: StockVisibilityReason } {
  const level = (visibility ?? "").trim() || "BANDS";
  if (!(STOCK_VISIBILITIES as readonly string[]).includes(level)) {
    return { ok: false, reason: "stock_visibility_invalid" };
  }

  const raw = (lowQty ?? "").trim().replace(",", ".");
  let low: number | null = null;
  if (raw) {
    if (!/^\d+(\.\d{1,3})?$/.test(raw)) return { ok: false, reason: "stock_low_invalid" };
    const parsed = Number(raw);
    if (!(parsed > 0) || parsed > STOCK_LOW_MAX) return { ok: false, reason: "stock_low_invalid" };
    low = parsed;
  }

  return { ok: true, value: { visibility: level as StockVisibility, lowQty: low } };
}

/**
 * Склейка двух взглядов на один и тот же товар в одном месте: товар лежит на двух полках
 * одной точки чаще, чем кажется, и две строки читались бы как два места (`nearbyPlaces`
 * в DS). Видимость у них одна — обе полки принадлежат одному предложению, — поэтому
 * числа складываются, а полоса берётся сильнейшая: «есть» старше «мало», «мало» старше
 * «нет». Наличие при склейке побеждает: есть хоть на одной полке — значит здесь есть.
 */
export function mergeStockViews(a: StockView, b: StockView): StockView {
  if (a.kind === "exact" && b.kind === "exact") return { kind: "exact", qty: a.qty + b.qty };
  if (a.kind === "band" && b.kind === "band") {
    const rank = { in: 3, low: 2, out: 1 } as const;
    return rank[a.band] >= rank[b.band] ? a : b;
  }
  // Разные виды у одного предложения невозможны (видимость одна), но если это всё же
  // случилось — побеждает тот, который что-то утверждает.
  return a.kind === "hidden" || a.kind === "none" ? b : a;
}
