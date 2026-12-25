/**
 * Предложение из базы → начальные значения формы цены (`OfferInitial`). Одна сборка на
 * мастер позиции (DK) и экран создания занятия (IY): вторая копия этих трёх десятков
 * полей разошлась бы с первой первой же новой колонкой (урок BX).
 */
import type { OfferInitial } from "@/components/offers/offer-form";
import type { readOfferForCabinet } from "@/lib/products/offers-read";

type CabinetOffer = NonNullable<
  Awaited<ReturnType<typeof readOfferForCabinet>>
>;

export function offerInitialFromRow(offer: CabinetOffer): OfferInitial {
  return {
    price: String(offer.price),
    currency: offer.currency,
    unit: offer.unit,
    cashbackPercent:
      offer.cashbackPercent === null ? "" : String(offer.cashbackPercent),
    referralPercent:
      offer.referralPercent === null ? "" : String(offer.referralPercent),
    taxPercent: offer.taxPercent === null ? "" : String(offer.taxPercent),
    saleRules: offer.saleRules ?? "",
    shareSalesWithOwner: offer.shareSalesWithOwner,
    onlineUrl: offer.onlineUrl ?? "",
    passVisits: offer.passVisits === null ? "" : String(offer.passVisits),
    passValidDays:
      offer.passValidDays === null ? "" : String(offer.passValidDays),
    passAppliesToProductId: offer.passAppliesToProductId ?? "",
    livePlatform: offer.livePlatform ?? "",
    livePlatformCustom: offer.livePlatformCustom ?? "",
    liveUrl: offer.liveUrl ?? "",
    liveOpensMin: offer.liveOpensMin === null ? "" : String(offer.liveOpensMin),
    cancelCutoffHours:
      offer.cancelCutoffHours === null ? "" : String(offer.cancelCutoffHours),
    courseAccessDays:
      offer.courseAccessDays === null ? "" : String(offer.courseAccessDays),
    courseDeviceLimit:
      offer.courseDeviceLimit === null ? "" : String(offer.courseDeviceLimit),
    cancelPolicy: offer.cancelPolicy ?? "",
    warrantyMonths: offer.warrantyMonths ? String(offer.warrantyMonths) : "",
    warrantyTerms: offer.warrantyTerms ?? "",
    returnDays: offer.returnDays ? String(offer.returnDays) : "",
    returnPolicy: offer.returnPolicy ?? "",
    providerCancelTerms: offer.providerCancelTerms ?? "",
    status: offer.status,
    exists: true,
    // Мастер (слайс DK) правит страны той же формой предложения, а пустой
    // список читается как страна предприятия (слайс EG).
    sellCountries: offer.sellCountries,
    sellChannels: offer.sellChannels,
    // Режим цены (слайс ER): мастер правит его той же формой.
    priceMode: offer.priceMode,
    priceTiers: offer.priceTiers.map((tier) => ({
      minQty: String(tier.minQty),
      price: tier.price === null ? "" : String(tier.price),
      discountPercent:
        tier.discountPercent === null ? "" : String(tier.discountPercent),
    })),
    // Видимость остатка (слайс EX): мастер правит её той же формой.
    stockVisibility: offer.stockVisibility,
    lotTracking: offer.lotTracking,
    stockLowQty: offer.stockLowQty === null ? "" : String(offer.stockLowQty),
    negotiateMinPrice:
      offer.negotiateMinPrice === null ? "" : String(offer.negotiateMinPrice),
    negotiateReplyHours:
      offer.negotiateReplyHours === null
        ? ""
        : String(offer.negotiateReplyHours),
    negotiateFromQty:
      offer.negotiateFromQty === null ? "" : String(offer.negotiateFromQty),
  };
}
