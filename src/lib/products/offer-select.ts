/**
 * Поля предложения, которыми читается **текущая** строка перед частичной записью.
 *
 * Жил внутри маршрута `PUT /api/merchant/v1/offers/<ref>` (слайс EN); вынесен в слайсе IS,
 * потому что тем же правилом пишут массовые действия списка товаров. Набор привязан к
 * `OfferRow` типом: поле, которое `offerInputFromRow` читает, а набор не выбирает,
 * не собирается — иначе частичная запись стирает его молча.
 */
import type { OfferRow } from "@/lib/products/offer-api";

/** Поля, которыми отвечают оба маршрута: состояние предложения после записи. */
export const OFFER_SELECT = {
  id: true,
  sku: true,
  price: true,
  currency: true,
  unit: true,
  cashbackPercent: true,
  taxPercent: true,
  saleRules: true,
  onlineUrl: true,
  status: true,
  sellCountries: true,
  sellChannels: true,
  shareSalesWithOwner: true,
  // Ставка рекомендации (слайс GI). Её не было в наборе, и частичный `PUT` по ключу
  // стирал её молча: `offerInputFromRow` читал `undefined` как «пусто» (найдено слайсом IS).
  referralPercent: true,
  recallHoldAt: true,
  accessRevokedAt: true,
  exportHoldAt: true,
  exportHoldReason: true,
  licenseHoldAt: true,
  passVisits: true,
  passValidDays: true,
  passAppliesToProductId: true,
  livePlatform: true,
  livePlatformCustom: true,
  liveUrl: true,
  liveOpensMin: true,
  cancelCutoffHours: true,
  cancelPolicy: true,
  courseAccessDays: true,
  courseDeviceLimit: true,
  warrantyMonths: true,
  warrantyTerms: true,
  returnDays: true,
  returnPolicy: true,
  providerCancelTerms: true,
  // Режим цены и ступени (слайс ER): API их не меняет, но частичная запись обязана их
  // сохранить — иначе первый же `PUT` сбросил бы режим и стёр ступени молча.
  priceMode: true,
  negotiateMinPrice: true,
  negotiateReplyHours: true,
  negotiateFromQty: true,
  priceTiers: { select: { minQty: true, price: true, discountPercent: true } },
  // Видимость остатка (слайс EX): её API меняет, и прежнее значение обязано дойти до
  // проверки — `PUT` без этих полей уровень не сбрасывает.
  stockVisibility: true,
  lotTracking: true,
  stockLowQty: true,
} as const satisfies Record<keyof OfferRow, unknown> & Record<string, unknown>;
