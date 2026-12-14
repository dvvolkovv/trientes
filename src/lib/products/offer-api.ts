/**
 * Тело `PUT /api/merchant/v1/offers/<ref>` → полный `OfferInput` (слайс EN) — чистый
 * модуль, без Prisma и сети.
 *
 * **Запись частичная: что не названо, не меняется.** Предложение несёт два с лишним
 * десятка полей — условия абонемента (DJ), онлайн-занятия (DZ), видеокурса (EC),
 * гарантии и возврата (EJ), страны и каналы (EG). Внешняя система о них не знает, и
 * полное замещение стёрло бы их молча — а молчаливая потеря хуже отказа (правило BK).
 * Поэтому тело сливается с **текущей строкой**, и в проверку (`validateOffer`) идёт
 * уже полный набор: второго набора правил цены в проекте нет (правило BI).
 *
 * Разбора «на всякий случай» здесь нет: негодный тип поля — отказ вслух с его именем, а
 * не догадка о том, что человек имел в виду (прецедент `parseGtin` в BB).
 */
import type { OfferInput } from "@/lib/products/offers-rules";

/** Строка предложения в том виде, в каком её читает маршрут. */
export type OfferRow = {
  price: unknown;
  currency: string;
  unit: string;
  cashbackPercent: unknown;
  referralPercent: unknown;
  taxPercent: unknown;
  saleRules: string | null;
  onlineUrl: string | null;
  passVisits: number | null;
  passValidDays: number | null;
  passAppliesToProductId: string | null;
  livePlatform: string | null;
  livePlatformCustom: string | null;
  liveUrl: string | null;
  liveOpensMin: number | null;
  cancelCutoffHours: number | null;
  cancelPolicy: string | null;
  courseAccessDays: number | null;
  courseDeviceLimit: number | null;
  sellCountries: string[];
  sellChannels: string[];
  warrantyMonths: number | null;
  warrantyTerms: string | null;
  returnDays: number | null;
  returnPolicy: string | null;
  providerCancelTerms: string | null;
  shareSalesWithOwner: boolean;
  /**
   * Режим цены и ступени (слайс ER). API их **не меняет** — у него нет такого поля, — но
   * дотащить их до проверки обязан: без этого первый же `PUT` сбросил бы режим на
   * фиксированный и стёр ступени молча (правило BK, и дословно обещание этого модуля
   * «что не названо, не меняется»).
   */
  priceMode: string;
  negotiateMinPrice: unknown;
  negotiateReplyHours: number | null;
  negotiateFromQty: unknown;
  priceTiers: readonly { minQty: unknown; price: unknown; discountPercent: unknown }[];
  /**
   * Видимость остатка и порог «мало» (слайс EX). Их API **меняет** — учётная система
   * знает, сколько у неё на складе, и вправе решить, показывать число покупателю или
   * нет, — но дотащить текущее значение до проверки всё равно обязан: `PUT` без этих
   * полей не должен сбрасывать уровень к умолчанию (обещание «что не названо, не
   * меняется»).
   */
  stockVisibility: string;
  stockLowQty: unknown;
  /**
   * Учёт партий (слайс EY). Его API тоже меняет — партии ведёт как раз учётная система, —
   * и так же обязан дотащить текущее значение: `PUT` без поля не должен выключать учёт.
   */
  lotTracking: boolean;
};

const num = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return String(value);
  // `Prisma.Decimal` и прочее, что умеет говорить о себе строкой.
  if (typeof value === "object" && "toString" in (value as object)) return String(value);
  return String(value);
};

/**
 * Текущая строка как форма. Это и есть основа слияния: внешняя система правит одно поле,
 * остальные обязаны дойти до проверки такими, какими лежат в базе.
 */
export function offerInputFromRow(row: OfferRow): OfferInput {
  return {
    price: num(row.price),
    currency: row.currency,
    unit: row.unit,
    cashbackPercent: num(row.cashbackPercent),
    referralPercent: num(row.referralPercent),
    taxPercent: num(row.taxPercent),
    onlineUrl: row.onlineUrl,
    saleRules: row.saleRules,
    passVisits: row.passVisits === null ? "" : String(row.passVisits),
    passValidDays: row.passValidDays === null ? "" : String(row.passValidDays),
    passAppliesToProductId: row.passAppliesToProductId,
    livePlatform: row.livePlatform,
    livePlatformCustom: row.livePlatformCustom,
    liveUrl: row.liveUrl,
    liveOpensMin: row.liveOpensMin === null ? "" : String(row.liveOpensMin),
    cancelCutoffHours: row.cancelCutoffHours === null ? "" : String(row.cancelCutoffHours),
    cancelPolicy: row.cancelPolicy,
    courseAccessDays: row.courseAccessDays === null ? "" : String(row.courseAccessDays),
    courseDeviceLimit: row.courseDeviceLimit === null ? "" : String(row.courseDeviceLimit),
    sellCountries: row.sellCountries,
    sellChannels: row.sellChannels,
    warrantyMonths: row.warrantyMonths === null ? "" : String(row.warrantyMonths),
    warrantyTerms: row.warrantyTerms,
    returnDays: row.returnDays === null ? "" : String(row.returnDays),
    returnPolicy: row.returnPolicy,
    providerCancelTerms: row.providerCancelTerms,
    shareSalesWithOwner: row.shareSalesWithOwner,
    priceMode: row.priceMode,
    negotiateMinPrice: num(row.negotiateMinPrice),
    negotiateReplyHours: row.negotiateReplyHours === null ? "" : String(row.negotiateReplyHours),
    negotiateFromQty: num(row.negotiateFromQty),
    priceTiers: row.priceTiers.map((t) => ({
      minQty: num(t.minQty),
      price: num(t.price),
      discountPercent: num(t.discountPercent),
    })),
    stockVisibility: row.stockVisibility,
    stockLowQty: num(row.stockLowQty),
    lotTracking: row.lotTracking === true,
  };
}

/**
 * Поля, которые принимает API, и ничего больше. Внешней системе дана **коммерческая**
 * часть предложения: цена, единица, ставки, правила продажи, ссылка, страны и каналы,
 * артикул и пауза. Условия занятий, абонементов и курсов правятся в кабинете: у них своя
 * проверка, свои экраны и свой смысл, и ставить их в один ряд с ценой значило бы
 * пообещать внешней системе понимание, которого у неё нет.
 */
export const OFFER_API_FIELDS = [
  "price",
  "currency",
  "unit",
  "cashback_percent",
  "tax_percent",
  "sale_rules",
  "online_url",
  "sell_countries",
  "sell_channels",
  "share_sales_with_owner",
  "stock_visibility",
  "stock_low_qty",
  "sku",
  "status",
] as const;

export type OfferPatch = {
  offer: Partial<OfferInput>;
  sku?: string | null;
  status?: "ACTIVE" | "PAUSED";
};

export type PatchFail = { ok: false; reason: "body_invalid" | "field_invalid" | "empty"; field?: string };
export type PatchOk = { ok: true; patch: OfferPatch };

/** Число или строка — одно и то же: учётные системы шлют и `9.5`, и `"9.50"`. */
function scalar(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string") return value;
  return undefined;
}

function list(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return undefined;
    out.push(item);
  }
  return out;
}

/**
 * Разбор тела. Незнакомый ключ — **отказ**, а не тишина: учётная система, набравшая
 * `prise`, должна услышать это, а не считать, что цена сохранена (правило BI «обманка
 * хуже отказа»). Пустое тело тоже отказ: PUT без единого поля ничего не значит.
 */
export function parseOfferPatch(body: unknown): PatchOk | PatchFail {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, reason: "body_invalid" };
  const raw = body as Record<string, unknown>;
  for (const key of Object.keys(raw)) {
    if (!(OFFER_API_FIELDS as readonly string[]).includes(key)) {
      return { ok: false, reason: "field_invalid", field: key };
    }
  }
  if (Object.keys(raw).length === 0) return { ok: false, reason: "empty" };

  const offer: Partial<OfferInput> = {};
  const patch: OfferPatch = { offer };

  const text = (key: string, apply: (value: string) => void): PatchFail | null => {
    if (!(key in raw)) return null;
    const value = scalar(raw[key]);
    if (value === undefined) return { ok: false, reason: "field_invalid", field: key };
    // `null` значит «снять»: пустое поле снимает ставку, а не пишет ноль (правило BD).
    apply(value === null ? "" : value.trim());
    return null;
  };

  const errors: PatchFail[] = [];
  const push = (e: PatchFail | null) => {
    if (e) errors.push(e);
  };

  push(text("price", (v) => (offer.price = v)));
  push(text("currency", (v) => (offer.currency = v.toUpperCase())));
  push(text("unit", (v) => (offer.unit = v)));
  push(text("cashback_percent", (v) => (offer.cashbackPercent = v)));
  push(text("referral_percent", (v) => (offer.referralPercent = v)));
  push(text("tax_percent", (v) => (offer.taxPercent = v)));
  push(text("sale_rules", (v) => (offer.saleRules = v || null)));
  push(text("online_url", (v) => (offer.onlineUrl = v || null)));
  push(text("sku", (v) => (patch.sku = v || null)));
  // Видимость остатка (слайс EX): негодный уровень отвергнет `validateOffer` своими
  // словами — второго списка уровней здесь не заводим (правило BI).
  push(text("stock_visibility", (v) => (offer.stockVisibility = v.toUpperCase() || "BANDS")));
  push(text("stock_low_qty", (v) => (offer.stockLowQty = v)));
  // Учёт партий (слайс EY): булево поле, и незнакомое значение — отказ по имени поля, а
  // не молчаливое «выключено».
  if ("lot_tracking" in raw) {
    const flag = raw.lot_tracking;
    if (typeof flag !== "boolean") return { ok: false, reason: "field_invalid", field: "lot_tracking" };
    offer.lotTracking = flag;
  }
  if (errors.length > 0) return errors[0]!;

  if ("sell_countries" in raw) {
    const countries = list(raw.sell_countries);
    if (!countries) return { ok: false, reason: "field_invalid", field: "sell_countries" };
    offer.sellCountries = countries.map((c) => c.trim().toUpperCase()).filter(Boolean);
  }
  if ("sell_channels" in raw) {
    const channels = list(raw.sell_channels);
    if (!channels) return { ok: false, reason: "field_invalid", field: "sell_channels" };
    offer.sellChannels = channels.map((c) => c.trim().toUpperCase()).filter(Boolean);
  }
  if ("share_sales_with_owner" in raw) {
    if (typeof raw.share_sales_with_owner !== "boolean") {
      return { ok: false, reason: "field_invalid", field: "share_sales_with_owner" };
    }
    offer.shareSalesWithOwner = raw.share_sales_with_owner;
  }
  if ("status" in raw) {
    const value = raw.status;
    if (value !== "ACTIVE" && value !== "PAUSED") return { ok: false, reason: "field_invalid", field: "status" };
    patch.status = value;
  }

  return { ok: true, patch };
}

/**
 * Слияние. Поля, которых в патче нет, берутся из текущей строки; у нового предложения
 * основой служат умолчания, и тогда цена, валюта и единица обязательны — их проверит
 * `validateOffer` своими словами, а не это слияние (у правила цены один автор).
 */
export function mergeOfferInput(base: OfferInput, patch: Partial<OfferInput>): OfferInput {
  return { ...base, ...patch };
}

/** Умолчания нового предложения: поля, которых внешняя система может не назвать. */
export function emptyOfferInput(): OfferInput {
  return {
    price: "",
    currency: "",
    unit: "pcs",
    cashbackPercent: "",
    referralPercent: "",
    taxPercent: "",
    onlineUrl: null,
    saleRules: null,
    passVisits: "",
    passValidDays: "",
    passAppliesToProductId: null,
    livePlatform: null,
    livePlatformCustom: null,
    liveUrl: null,
    liveOpensMin: "",
    cancelCutoffHours: "",
    cancelPolicy: null,
    courseAccessDays: "",
    courseDeviceLimit: "",
    sellCountries: [],
    sellChannels: ["OFFLINE"],
    warrantyMonths: "",
    warrantyTerms: null,
    returnDays: "",
    returnPolicy: null,
    providerCancelTerms: null,
    shareSalesWithOwner: false,
    // Новое предложение заводится с фиксированной ценой: умолчание ничего не обещает
    // покупателю, а режим выбирает сам продавец (слайс ER).
    priceMode: "FIXED",
    priceTiers: [],
    negotiateMinPrice: "",
    negotiateReplyHours: "",
    negotiateFromQty: "",
    // Видимость остатка (слайс EX): умолчание — полоса «в наличии / нет», то есть ровно
    // то, что прод показывал до слайса.
    stockVisibility: "BANDS",
    stockLowQty: "",
    lotTracking: false,
  };
}
