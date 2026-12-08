/**
 * Акция продавца по своему предложению (ТЗ WPP 25.1) — чистые правила, без Prisma.
 * Слайс EU, спека `docs/superpowers/specs/2026-12-08-wpp-seller-sale-promo-design.md`.
 *
 * Акция — **уценка действующей цены на срок**, а не сообщение. Объект рассылки у
 * предприятия уже есть (`MerchantPromo`, BG) со своей аудиторией и суточной квотой; одна
 * строка на два смысла означала бы, что ограничитель рассылки молча гасит цену (дословно
 * разбор BY «реклама — своя строка, а не акция»).
 *
 * Правило читают раздел «Где взять», блок цены карточки, витрина предприятия, касса,
 * публичное API и фид карты — поэтому оно одно и чистое (урок BX о двух сборках одной
 * витрины).
 */
import { hasLink } from "@/lib/promos/rules";
import { CASHBACK_MAX, CASHBACK_MIN } from "@/lib/products/offers-rules";
import { TIER_DISCOUNT_MAX, TIER_DISCOUNT_MIN } from "@/lib/products/price-modes";
import { cashbackWithinLimits, type SaleLimits } from "@/lib/policies/settings";

const DAY = 24 * 60 * 60 * 1000;

/**
 * Акция длиной в полгода — это не акция, а цена; для цены есть само предложение (BC).
 * Потолок заодно страхует от описки в годе, которая повесила бы уценку навсегда.
 */
export const SALE_MAX_DAYS = 180;
/** Подпись покупателю читают строкой под ценой; длиннее её там никто не прочтёт. */
export const SALE_NOTE_MAX = 600;
/** Границы скидки — те же, что у ступени цены: второй набор чисел разошёлся бы с первым. */
export const SALE_DISCOUNT_MIN = TIER_DISCOUNT_MIN;
export const SALE_DISCOUNT_MAX = TIER_DISCOUNT_MAX;
/**
 * Сколько дней без продаж считать залежалым (ТЗ 25.1: «CRM отмечает партии, у которых нет
 * продаж, и предлагает акцию»). Срока годности в данных нет ни одной колонкой (решения BC
 * и DV), поэтому подсказываем по тому, что есть, — по остатку, который не двигается.
 */
export const SALE_STALE_DAYS = 30;

export type SaleInput = {
  discountPercent: string;
  cashbackPercent: string;
  /** `YYYY-MM-DD`: часа у срока нет — пояса у предприятия в данных нет (решение BF). */
  endsAt: string;
  note?: string | null;
  warehouseId?: string | null;
  urgent?: boolean;
  bulkDeal?: boolean;
};

export type SaleValue = {
  discountPercent: number | null;
  cashbackPercent: number | null;
  endsAt: Date;
  note: string | null;
  warehouseId: string | null;
  urgent: boolean;
  bulkDeal: boolean;
};

/**
 * Коды отказа — списком, а не только типом: по нему тест требует слова у каждого
 * (забытая подпись выходила бы на экран ключом — дефекты DG, DJ, BF).
 */
export const SALE_REASONS = [
  "promo_empty",
  "discount_invalid",
  "discount_over_limit",
  "cashback_invalid",
  "cashback_forbidden",
  "cashback_out_of_range",
  "window_invalid",
  "window_past",
  "window_too_long",
  "note_has_link",
  // Отказы двери записи: живая акция уже есть, предложения нет, чужой склад, повторная
  // остановка. Их слова читает тот же словарь.
  "promo_active",
  "offer_missing",
  "warehouse_unknown",
  "already_stopped",
  "forbidden",
] as const;

export type SaleReason = (typeof SALE_REASONS)[number];

const fail = (reason: SaleReason) => ({ ok: false as const, reason });

function percent(raw: string, min: number, max: number): number | null | "bad" {
  const text = raw.trim().replace(",", ".");
  if (!text) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return "bad";
  const value = Number(text);
  if (value < min || value > max) return "bad";
  return Math.round(value * 100) / 100;
}

/**
 * Разбор запуска акции. `limits` — пределы производителя из политики паспорта (ТЗ 25.1:
 * «пределы задаёт производитель; акция в пределах запускается сразу, за пределами — по
 * согласованию»). Согласование — существующая дверь торга прайса (EQ), и второго пути к
 * ней не заводим (правило BI).
 */
export function parseSale(
  input: SaleInput,
  limits: SaleLimits,
  now: Date,
): { ok: true; value: SaleValue } | { ok: false; reason: SaleReason; limit?: number } {
  const discount = percent(input.discountPercent, SALE_DISCOUNT_MIN, SALE_DISCOUNT_MAX);
  if (discount === "bad") return fail("discount_invalid");
  const cashback = percent(input.cashbackPercent, CASHBACK_MIN, CASHBACK_MAX);
  if (cashback === "bad") return fail("cashback_invalid");
  // Акция без обоих инструментов ничего не обещает, а на экране читалась бы как
  // «здесь уценка» (приём `settings_empty` ES и `permissions_empty` BE).
  if (discount === null && cashback === null) return fail("promo_empty");

  if (discount !== null && limits.discountMax !== null && discount > limits.discountMax) {
    return { ok: false, reason: "discount_over_limit", limit: limits.discountMax };
  }
  // Кэшбэк акции — тот же кэшбэк, и предел у него тот же (ES). `prev = null`, потому что
  // акция объявляет **новое** обещание: сравнивать её с прежней ставкой предложения
  // незачем, иначе уценка унаследовала бы право на ставку вне нынешних пределов.
  const verdict = cashbackWithinLimits(cashback, null, limits.cashback);
  if (!verdict.ok) {
    return {
      ok: false,
      reason: verdict.reason,
      limit: verdict.reason === "cashback_out_of_range" ? (limits.cashback.max ?? undefined) : undefined,
    };
  }

  const raw = input.endsAt.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return fail("window_invalid");
  const ms = Date.parse(`${raw}T00:00:00.000Z`);
  if (Number.isNaN(ms)) return fail("window_invalid");
  // Названный день входит в срок целиком: «до 15 декабря» значит включая пятнадцатое.
  const endsAt = new Date(ms + DAY - 1);
  if (endsAt.getTime() < now.getTime()) return fail("window_past");
  if (endsAt.getTime() - now.getTime() > SALE_MAX_DAYS * DAY) return fail("window_too_long");

  const note = (input.note ?? "").trim();
  // Ссылок в подписи нет (правило BG): строку читает покупатель на нашей странице, и за
  // ссылку в ней отвечали бы мы.
  if (note && hasLink(note)) return fail("note_has_link");

  return {
    ok: true,
    value: {
      discountPercent: discount,
      cashbackPercent: cashback,
      endsAt,
      note: note ? note.slice(0, SALE_NOTE_MAX) : null,
      warehouseId: (input.warehouseId ?? "").trim() || null,
      urgent: input.urgent === true,
      bulkDeal: input.bulkDeal === true,
    },
  };
}

/** Строка акции, как она лежит в базе (числа уже обычные, не Decimal). */
export type SalePromoRow = {
  id: string;
  discountPercent: number | null;
  cashbackPercent: number | null;
  bulkDeal: boolean;
  urgent: boolean;
  note: string | null;
  warehouseId: string | null;
  startsAt: Date;
  endsAt: Date;
  stoppedAt: Date | null;
};

export type SaleState = "running" | "stopped" | "finished";

/**
 * Состояние акции **выводится**, а не хранится: истёкшая гаснет сама в тот же миг, и
 * прогона под это не нужно ни одного — прогон мог бы не состояться, и уценка прожила бы
 * лишний день (дословно правило AS об истёкшем праве).
 */
export function saleState(promo: Pick<SalePromoRow, "startsAt" | "endsAt" | "stoppedAt">, at: Date): SaleState {
  if (promo.stoppedAt) return "stopped";
  if (at.getTime() > promo.endsAt.getTime()) return "finished";
  return "running";
}

export function saleLive(promo: Pick<SalePromoRow, "startsAt" | "endsAt" | "stoppedAt">, at: Date): boolean {
  return saleState(promo, at) === "running";
}

/**
 * Действует ли акция в этом месте. Привязка к складу сужает **и цену**: касса продаёт с
 * полки (CK), поэтому на другой полке цена обычная, а на витрине акционная стоит с
 * подписью места — иначе покупатель приехал бы не туда.
 *
 * `warehouseId === undefined` означает «место не названо» (витрина, карточка товара):
 * тогда акция действует — она у продавца есть, а где именно, сказано строкой.
 */
export function saleAppliesHere(promo: Pick<SalePromoRow, "warehouseId">, warehouseId?: string | null): boolean {
  if (!promo.warehouseId) return true;
  if (warehouseId === undefined) return true;
  return promo.warehouseId === warehouseId;
}

export type SaleApplied = {
  /** Цена после скидки акции. */
  price: number;
  /** Цена до акции — её показывают зачёркнутой рядом. */
  priceBefore: number;
  /** Ставка **первой ступени** лестницы BD после акции: страну акция переопределяет. */
  cashbackPercent: number | null;
  discountPercent: number | null;
  applied: boolean;
};

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Применение акции — последний слой цены: страновая цена (EI) → ступень по количеству
 * (ER) → скидка акции. Порядок именно такой: акция уценяет то, что получилось, иначе две
 * скидки спорили бы за одну цену.
 *
 * Кэшбэк акции подменяет **первую ступень** лестницы «товар → категория → предприятие»
 * (BD), как это делает страна (EI). Второй лестницы не заводим.
 */
export function applySale(input: {
  price: number;
  cashbackPercent: number | null;
  promo: SalePromoRow | null;
  at: Date;
  warehouseId?: string | null;
}): SaleApplied {
  const base = round2(input.price);
  const promo = input.promo;
  if (!promo || !saleLive(promo, input.at) || !saleAppliesHere(promo, input.warehouseId)) {
    return {
      price: base,
      priceBefore: base,
      cashbackPercent: input.cashbackPercent,
      discountPercent: null,
      applied: false,
    };
  }
  const price = promo.discountPercent === null ? base : round2(base * (1 - promo.discountPercent / 100));
  return {
    price,
    priceBefore: base,
    cashbackPercent: promo.cashbackPercent ?? input.cashbackPercent,
    discountPercent: promo.discountPercent,
    applied: true,
  };
}

/**
 * Залежалось ли предложение (ТЗ 25.1, подсказка CRM). Остаток есть, а продаж не было
 * `days` дней — или не было вовсе. Своего числа скидки не предлагаем: это было бы наше
 * число в чужом обещании (правило BD).
 */
export function isStaleStock(
  input: { inStock: boolean; lastSaleAt: Date | null },
  at: Date,
  days: number = SALE_STALE_DAYS,
): boolean {
  if (!input.inStock) return false;
  if (!input.lastSaleAt) return true;
  return at.getTime() - input.lastSaleAt.getTime() > days * DAY;
}

/**
 * Акция, действующая здесь и сейчас. Одна функция на кассу сервера и на предпросмотр в
 * браузере: расхождение двух сборок одного расчёта живой прогон BX уже показывал.
 */
export function activeSale(
  sale: SalePromoRow | null | undefined,
  at: Date,
  warehouseId?: string | null,
): SalePromoRow | null {
  if (!sale) return null;
  if (!saleLive(sale, at)) return null;
  if (!saleAppliesHere(sale, warehouseId)) return null;
  return sale;
}
