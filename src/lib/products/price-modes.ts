/**
 * Режимы цены предложения — чистые правила, без Prisma (ТЗ WPP 19.1, слайс ER). Спека
 * `docs/superpowers/specs/2026-12-08-wpp-price-modes-design.md`.
 *
 * Правило читают четыре места: форма предложения, витрина покупателя, касса и дверь
 * розничного торга. Вторая копия разошлась бы с первой — болезнь, которой уже болел
 * список локалей (уборка AU).
 */
import { parseAmount } from "@/lib/products/offers-rules";

export const PRICE_MODES = ["FIXED", "TIERED", "NEGOTIABLE", "ON_REQUEST", "MIXED"] as const;
export type PriceMode = (typeof PRICE_MODES)[number];

export function isPriceMode(raw: unknown): raw is PriceMode {
  return typeof raw === "string" && (PRICE_MODES as readonly string[]).includes(raw);
}

/** Сторожа, а не нормы. */
export const MAX_PRICE_TIERS = 12;
/** Скидка ступени: ниже — не скидка, выше — почти наверняка набрали 90 вместо 9. */
export const TIER_DISCOUNT_MIN = 0.1;
export const TIER_DISCOUNT_MAX = 90;
/** Срок ответа продавца: сутки, неделя, месяц — всё разумно; год уже не обещание. */
export const REPLY_HOURS_MAX = 720;

export type PriceTier = {
  /** Ступень действует от этого количества включительно. */
  minQty: number;
  /** Либо цена, либо процент от базовой — у числа один автор. */
  price: number | null;
  discountPercent: number | null;
};

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Режим показывает покупателю цену сам по себе: у договорной и «по запросу» публичной
 * цены нет вовсе, и подставлять базовую нельзя — продавец её покупателю не обещал.
 */
export function hasPublicPrice(mode: PriceMode): boolean {
  return mode === "FIXED" || mode === "TIERED" || mode === "MIXED";
}

/** Ступени имеют смысл только там, где цена зависит от количества. */
export function usesTiers(mode: PriceMode): boolean {
  return mode === "TIERED" || mode === "MIXED";
}

/** Торг возможен: договорная и по запросу — всегда, смешанная — от названного объёма. */
export function allowsNegotiation(mode: PriceMode): boolean {
  return mode === "NEGOTIABLE" || mode === "ON_REQUEST" || mode === "MIXED";
}

/**
 * Вправе ли покупатель назвать **свою** цену в ходе торга. При «по запросу» расчёт
 * присылает продавец (так в ТЗ), и поле цены покупателю не показывается вовсе: кнопка,
 * за которой действие отвечает отказом, хуже её отсутствия (правило BI).
 */
export function allowsBuyerPrice(mode: PriceMode): boolean {
  return mode === "NEGOTIABLE" || mode === "MIXED";
}

/**
 * Можно ли просить цену при этом количестве. У смешанного режима ниже порога цена
 * фиксированная, и торг там означал бы, что витринная цена ничего не значит.
 */
export function canAskPrice(
  offer: { priceMode: PriceMode; negotiateFromQty: number | null },
  qty: number | null,
): boolean {
  if (!allowsNegotiation(offer.priceMode)) return false;
  if (offer.priceMode !== "MIXED") return true;
  if (offer.negotiateFromQty === null) return false;
  return qty !== null && qty >= offer.negotiateFromQty;
}

export type TierPick = {
  price: number;
  /** Ступень, которая дала цену. `null` — базовая цена предложения. */
  minQty: number | null;
  /** Процент скидки ступени, если цена получилась скидкой: его показывают рядом. */
  discountPercent: number | null;
};

/**
 * Цена за единицу при этом количестве. Выбирается **самая большая** подходящая ступень,
 * а не самая дешёвая: ступень от объёма и есть обещание «возьмёшь больше — дешевле», и
 * выбор по дешевизне отдал бы оптовую цену за одну штуку.
 *
 * Процент считается от **базовой** цены предложения: цепочки скидок у ступеней нет —
 * ступени взаимоисключающи по построению (одно количество — одна ступень).
 */
export function tierPrice(
  offer: { price: number; priceMode: PriceMode; priceTiers?: readonly PriceTier[] },
  qty: number,
): TierPick {
  if (!usesTiers(offer.priceMode) || !offer.priceTiers || offer.priceTiers.length === 0) {
    return { price: round2(offer.price), minQty: null, discountPercent: null };
  }
  const fits = offer.priceTiers
    .filter((t) => t.minQty <= qty && (t.price !== null || t.discountPercent !== null))
    .sort((a, b) => b.minQty - a.minQty);
  const top = fits[0];
  if (!top) return { price: round2(offer.price), minQty: null, discountPercent: null };
  if (top.price !== null) return { price: round2(top.price), minQty: top.minQty, discountPercent: null };
  const percent = top.discountPercent!;
  return {
    price: round2(offer.price * (1 - percent / 100)),
    minQty: top.minQty,
    discountPercent: percent,
  };
}

/** Самая низкая цена предложения — её покупатель читает как «от». */
export function lowestPrice(offer: {
  price: number;
  priceMode: PriceMode;
  priceTiers?: readonly PriceTier[];
}): number {
  if (!usesTiers(offer.priceMode) || !offer.priceTiers || offer.priceTiers.length === 0) {
    return round2(offer.price);
  }
  let min = round2(offer.price);
  for (const t of offer.priceTiers) {
    const value = t.price !== null ? t.price : t.discountPercent !== null ? offer.price * (1 - t.discountPercent / 100) : null;
    if (value === null) continue;
    if (round2(value) < min) min = round2(value);
  }
  return min;
}

/** Ступени по возрастанию порога — так их читают и так показывают. */
export function sortTiers<T extends { minQty: number }>(tiers: readonly T[]): T[] {
  return [...tiers].sort((a, b) => a.minQty - b.minQty);
}

/**
 * Что показать покупателю вместо цены.
 *
 * `amount` — одно число; `from` — «от X», рядом таблица ступеней; `negotiable` и
 * `on_request` — слова вместо числа: публичной цены у этих режимов нет (правило BD
 * «не названо» и «ноль» разные вещи, только тут вместо нуля базовая цена продавца).
 */
export type PriceView =
  | { kind: "amount"; price: number }
  | { kind: "from"; price: number }
  | { kind: "negotiable" }
  | { kind: "on_request" };

export function priceView(offer: {
  price: number;
  priceMode: PriceMode;
  priceTiers?: readonly PriceTier[];
}): PriceView {
  if (offer.priceMode === "NEGOTIABLE") return { kind: "negotiable" };
  if (offer.priceMode === "ON_REQUEST") return { kind: "on_request" };
  const low = lowestPrice(offer);
  if (usesTiers(offer.priceMode) && low < round2(offer.price)) return { kind: "from", price: low };
  return { kind: "amount", price: round2(offer.price) };
}

export type PriceModeInput = {
  mode: string;
  /** Строки формы: «100» и «8.50» или «100» и процент. */
  tiers: readonly { minQty: string; price: string; discountPercent: string }[];
  minPrice: string;
  replyHours: string;
  fromQty: string;
};

export type PriceModeReason =
  | "mode_invalid"
  | "tier_qty_invalid"
  | "tier_amount_required"
  | "tier_amount_conflict"
  | "tier_price_invalid"
  | "tier_discount_invalid"
  | "tier_duplicate"
  | "tiers_unexpected"
  | "tiers_required"
  | "too_many_tiers"
  | "min_price_invalid"
  | "reply_hours_invalid"
  | "from_qty_invalid"
  | "from_qty_unexpected";

export type PriceModeValue = {
  mode: PriceMode;
  tiers: PriceTier[];
  negotiateMinPrice: number | null;
  negotiateReplyHours: number | null;
  negotiateFromQty: number | null;
};

function parseQtyField(raw: string): number | null {
  const text = raw.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,3})?$/.test(text)) return null;
  const value = Number(text);
  return value > 0 ? value : null;
}

/**
 * Разбор режима целиком. Поля, которые режиму не нужны, отвергаются **вслух**, а не
 * обрезаются молча: продавец, набравший ступени и выбравший «договорную», должен
 * услышать, что ступени тут не действуют (правило BK о молчаливом обрезании).
 */
export function parsePriceMode(
  input: PriceModeInput,
): { ok: true; value: PriceModeValue } | { ok: false; reason: PriceModeReason } {
  if (!isPriceMode(input.mode)) return { ok: false, reason: "mode_invalid" };
  const mode = input.mode;

  const rows = input.tiers.filter(
    (t) => t.minQty.trim() !== "" || t.price.trim() !== "" || t.discountPercent.trim() !== "",
  );
  if (rows.length > MAX_PRICE_TIERS) return { ok: false, reason: "too_many_tiers" };
  if (rows.length > 0 && !usesTiers(mode)) return { ok: false, reason: "tiers_unexpected" };
  if (rows.length === 0 && mode === "TIERED") return { ok: false, reason: "tiers_required" };

  const tiers: PriceTier[] = [];
  const seen = new Set<number>();
  for (const row of rows) {
    const minQty = parseQtyField(row.minQty);
    if (minQty === null) return { ok: false, reason: "tier_qty_invalid" };
    if (seen.has(minQty)) return { ok: false, reason: "tier_duplicate" };
    seen.add(minQty);

    const hasPrice = row.price.trim() !== "";
    const hasDiscount = row.discountPercent.trim() !== "";
    if (hasPrice && hasDiscount) return { ok: false, reason: "tier_amount_conflict" };
    if (!hasPrice && !hasDiscount) return { ok: false, reason: "tier_amount_required" };

    if (hasPrice) {
      const price = parseAmount(row.price);
      if (price === null) return { ok: false, reason: "tier_price_invalid" };
      tiers.push({ minQty, price, discountPercent: null });
    } else {
      const value = Number(row.discountPercent.trim().replace(",", "."));
      if (!Number.isFinite(value) || value < TIER_DISCOUNT_MIN || value > TIER_DISCOUNT_MAX) {
        return { ok: false, reason: "tier_discount_invalid" };
      }
      tiers.push({ minQty, price: null, discountPercent: Math.round(value * 100) / 100 });
    }
  }

  // Минимальная цена и срок ответа относятся к торгу: у режима без торга их не бывает,
  // и принять их значило бы записать правило, которое никто не прочтёт.
  let negotiateMinPrice: number | null = null;
  if (input.minPrice.trim() !== "") {
    if (!allowsNegotiation(mode)) return { ok: false, reason: "min_price_invalid" };
    const parsed = parseAmount(input.minPrice);
    if (parsed === null) return { ok: false, reason: "min_price_invalid" };
    negotiateMinPrice = parsed;
  }

  let negotiateReplyHours: number | null = null;
  if (input.replyHours.trim() !== "") {
    if (!allowsNegotiation(mode)) return { ok: false, reason: "reply_hours_invalid" };
    const parsed = Number(input.replyHours.trim());
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > REPLY_HOURS_MAX) {
      return { ok: false, reason: "reply_hours_invalid" };
    }
    negotiateReplyHours = parsed;
  }

  let negotiateFromQty: number | null = null;
  const fromRaw = input.fromQty.trim();
  if (mode === "MIXED") {
    const parsed = parseQtyField(fromRaw);
    if (parsed === null) return { ok: false, reason: "from_qty_invalid" };
    negotiateFromQty = parsed;
  } else if (fromRaw !== "") {
    return { ok: false, reason: "from_qty_unexpected" };
  }

  return { ok: true, value: { mode, tiers: sortTiers(tiers), negotiateMinPrice, negotiateReplyHours, negotiateFromQty } };
}

/**
 * Предложение покупателя ниже минимума продавца отвергается **при вводе** (ТЗ 19.1).
 * Минимум относится к цене за единицу: количество покупатель называет сам, и считать
 * минимум от суммы значило бы менять правило с каждым его шагом.
 */
export function belowMinPrice(offer: { negotiateMinPrice: number | null }, price: number | null): boolean {
  if (offer.negotiateMinPrice === null || price === null) return false;
  return price < offer.negotiateMinPrice;
}

/** Срок ответа продавца от момента просьбы. Пусто — срок не обещан. */
export function replyDeadline(replyHours: number | null, at: Date): Date | null {
  if (replyHours === null) return null;
  return new Date(at.getTime() + replyHours * 3600_000);
}

/** Срок прошёл, а ответа нет — это видно словами, но заявку не закрывает. */
export function replyOverdue(replyBy: Date | null, at: Date): boolean {
  return Boolean(replyBy && replyBy.getTime() < at.getTime());
}
