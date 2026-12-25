/**
 * Умолчания **нового** предложения (слайс ES).
 *
 * Раньше пустое предложение собиралось дважды — в мастере DK и на странице паспорта, — и
 * это ровно тот дефект двух сборок, который живой прогон BX нашёл у витрины: один набор
 * умолчаний разъехался бы с другим в первую же правку. Теперь набор один, и политика
 * (ТЗ WPP 19) заполняет его теми значениями, которые назвал владелец.
 *
 * Пустая политика даёт ровно то, что было до слайса: фиксированная цена, евро, единица из
 * типа позиции, ничего не обещано.
 */
import type { OfferInitial } from "@/components/offers/offer-form";
import { unitsForKind } from "@/lib/products/kinds";
import type { PolicySettings } from "@/lib/policies/settings";

const num = (v: number | undefined) => (v === undefined ? "" : String(v));

export function emptyOfferInitial(args: {
  kind: string;
  policy?: PolicySettings | null;
  /**
   * Валюта, в которой ссылка оплаты предприятия примет платёж (слайс IT, ТЗ «цена в
   * валюте отображения из админ-панели эквайринга»). Политика старше: её валюту назвал
   * владелец явно, а несовпадение с ссылкой называет шаг «Оплата» словами.
   */
  payCurrency?: string | null;
  /** Ставка налога из проверенного профиля страны, только однозначная (`rateForKind`). */
  taxPercent?: number | null;
}): OfferInitial {
  const p = args.policy ?? {};
  return {
    price: "",
    currency: p.currency ?? args.payCurrency ?? "EUR",
    // Умолчание единицы — из типа позиции: у занятия это место, не штука.
    unit: unitsForKind(args.kind)[0],
    cashbackPercent: num(p.cashbackPercent),
    referralPercent: "",
    taxPercent: num(args.taxPercent ?? undefined),
    saleRules: "",
    shareSalesWithOwner: false,
    // Партии (слайс EY) по умолчанию не ведутся: большинству товаров они не нужны, а
    // включённый учёт требует партию у каждого прихода.
    lotTracking: false,
    onlineUrl: "",
    passVisits: "",
    passValidDays: "",
    passAppliesToProductId: "",
    livePlatform: "",
    livePlatformCustom: "",
    liveUrl: "",
    liveOpensMin: "",
    cancelCutoffHours: num(p.cancelCutoffHours),
    cancelPolicy: "",
    // Гарантия и возврат продавца (слайс EJ): пусто — обещания нет (не ноль).
    warrantyMonths: num(p.warrantyMonths),
    warrantyTerms: p.warrantyTerms ?? "",
    returnDays: num(p.returnDays),
    returnPolicy: p.returnPolicy ?? "",
    providerCancelTerms: "",
    courseAccessDays: "",
    courseDeviceLimit: "",
    status: "ACTIVE",
    exists: false,
    // Страны продаж (слайс EG): пусто — форма подставит страну предприятия, а пустой
    // список в базе читается как она же.
    sellCountries: [],
    sellChannels: [],
    // Режим цены (слайс ER). Умолчание — фиксированная цена: режим, обещающий покупателю
    // торг, должен быть назван человеком или политикой, а не взяться сам.
    priceMode: p.priceMode ?? "FIXED",
    priceTiers: [],
    negotiateMinPrice: "",
    negotiateReplyHours: num(p.negotiateReplyHours),
    negotiateFromQty: "",
    // Видимость остатка (слайс EX): умолчание политики, иначе прежняя полоса «в наличии /
    // нет в наличии» — ровно то, что прод показывал до слайса.
    stockVisibility: p.stockVisibility ?? "BANDS",
    stockLowQty: num(p.stockLowQty),
  };
}
