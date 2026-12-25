/**
 * Правила предложения продавца — чистые, без Prisma. Спека
 * `docs/superpowers/specs/2026-11-19-product-offers-warehouses-design.md`, раздел 2.
 *
 * Предложение — это цена, единица, ставка кэшбэка и правила продажи **одного продавца**.
 * В паспорт товара они не кладутся: иначе второй продавец той же бутылки воды обязан
 * завести второй паспорт, и карточка мира распадается на карточки магазинов.
 */
import { parseCourseTerms, type CourseTermsReason } from "@/lib/courses/rules";
import { CURRENCIES } from "@/lib/currency";
import { safeHttpUrl } from "@/lib/safe-url";
import { validateOfferPass } from "@/lib/passes/rules";
import { validateLive, type LiveReason } from "@/lib/classes/live";
import { CANCEL_CUTOFF_MAX_HOURS, MAX_CANCEL_POLICY } from "@/lib/classes/rules";
import { parseTaxPercent } from "@/lib/tax/vat";
import { parseSellScope } from "@/lib/export-control/rules";
import { MAX_PROVIDER_CANCEL, parseReturns, parseWarranty } from "@/lib/products/warranty";
import { parsePriceMode, type PriceMode, type PriceModeReason, type PriceTier } from "@/lib/products/price-modes";
import {
  parseStockVisibility,
  type StockVisibility,
  type StockVisibilityReason,
} from "@/lib/products/stock-visibility";

/**
 * Валюта цены — фиатная часть того же списка, что сайт уже умеет показывать. Второй
 * список валют в проекте разошёлся бы с первым (болезнь, которой уже болел список
 * локалей). Монеты из списка цен исключены сознательно: цену продажи задаёт фиат, а
 * монету выбирает покупатель при оплате — и курс там берёт эквайринг, не наше табло.
 */
const CRYPTO_CURRENCIES = new Set(["BTC", "ETH", "DASH"]);
export const OFFER_CURRENCIES = CURRENCIES.filter((c) => !CRYPTO_CURRENCIES.has(c));
export type OfferCurrency = (typeof OFFER_CURRENCIES)[number];

/** Единица измерения — свойство продавца: один продаёт колбасу килограммами, другой палками. */
export const OFFER_UNITS = [
  "pcs", "pack", "set", "kg", "g", "l", "ml", "m", "m2", "hour", "service",
  // Единицы типов позиции из ТЗ WPP (слайс DG): место в слоте у занятия, посещение у
  // абонемента, лицензия у цифрового товара. Ни одна из них не лежит на полке.
  "place", "visit", "license",
  // Порция — единица домашней еды из ТЗ WPP 20.1 (слайс DN). Своего реестра единиц
  // мини-паспорт не заводит: цена частника и цена продавца меряются одним и тем же.
  "portion",
] as const;
export type OfferUnit = (typeof OFFER_UNITS)[number];

/**
 * Единицы, которые работа, а не товар. Такая строка полки не требует и с полки не
 * списывается (правило кассы CK), поэтому и наличие у неё не считается остатком:
 * занятие по записи «кончиться на складе» не может. Правило одно на кассу и на
 * витрину — вторая копия разошлась бы с первой.
 */
const SERVICE_UNITS = new Set(["service", "hour", "place", "visit", "license"]);

export function isServiceUnit(unit: string): boolean {
  return SERVICE_UNITS.has(unit);
}

/**
 * Тот же набор для условий запроса. Выборки писали его руками (`["service", "hour"]`) —
 * и занятие с единицей «место» на карте не находилось вовсе, хотя место у него есть:
 * поймано живым прогоном DY. Список один, копий больше нет.
 */
export const SERVICE_UNIT_LIST: string[] = [...SERVICE_UNITS];

/** Ставка ниже — это не кэшбэк, выше — почти наверняка набрали 500 вместо 5,00. */
export const CASHBACK_MIN = 0.1;
export const CASHBACK_MAX = 50;

export const MAX_SALE_RULES = 2000;

/**
 * Ставка **рекомендателю** (слайс GI). Живёт здесь, рядом с пределами и разбором цены,
 * а не в `src/lib/referrals/rules.ts`: иначе два модуля ссылались бы друг на друга, а
 * `referrals/rules.ts` её только переэкспортирует — читающему она видна одним местом.
 *
 * Пустая строка значит «обещания нет» и снимает его: ноль сюда не проходит —
 * «рекомендация за 0 %» это обещание, которого никто не давал (правило BD).
 */
export function parseReferralRate(
  raw: string,
): { ok: true; value: number | null } | { ok: false; reason: "referral_invalid" } {
  const text = raw.trim();
  if (!text) return { ok: true, value: null };
  const parsed = parseAmount(text);
  if (parsed === null || parsed < CASHBACK_MIN || parsed > CASHBACK_MAX) {
    return { ok: false, reason: "referral_invalid" };
  }
  return { ok: true, value: parsed };
}

/**
 * Цена с клавиатуры телефона: запятая и точка значат одно и то же. Больше двух знаков
 * после запятой — не цена, а опечатка: валюты с тремя знаками у нас в списке нет.
 */
export function parseAmount(raw: string): number | null {
  const text = raw.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const value = Number(text);
  return value > 0 ? value : null;
}

export type OfferInput = {
  price: string;
  currency: string;
  unit: string;
  cashbackPercent: string;
  /// Ставка **рекомендателю** (слайс GI, ТЗ универсального профиля). Пусто — программы
  /// нет, и кнопка «Рекомендовать» на карточке не рисуется вовсе: у неё за спиной должно
  /// стоять обещание, а не ноль (правило BD).
  referralPercent?: string;
  /// Ставка налога, включённого в цену (слайс DR). Пусто — ставки нет, и чек о налоге
  /// молчит: «не указано» и «ноль» это разные вещи.
  taxPercent?: string;
  onlineUrl: string | null;
  saleRules: string | null;
  /// Условия абонемента (слайс DJ) — у предложения, а не у паспорта: обязательство
  /// исполняет продавец. Пусто у позиции не-абонемента и у безлимита.
  passVisits?: string;
  passValidDays?: string;
  passAppliesToProductId?: string | null;
  /// Онлайн live (слайс DZ): платформа, постоянная комната продавца и окно раскрытия
  /// ссылки. Пусто у позиции, у которой онлайн-занятий не бывает.
  livePlatform?: string | null;
  livePlatformCustom?: string | null;
  liveUrl?: string | null;
  liveOpensMin?: string | null;
  /// Срок своевременной отмены записи и правила отмены словами продавца (слайс EA).
  /// Пусто — срока нет, и любая отмена своевременна: молчание продавца правилом не
  /// является (прецедент «пустое поле снимает ставку, а не пишет ноль» в BD).
  cancelCutoffHours?: string | null;
  cancelPolicy?: string | null;
  /// Условия доступа к видеокурсу (слайс EC). Пусто — доступ без срока и без ограничения
  /// устройств: «навсегда» и «сколько угодно» выражаются именно пустотой.
  courseAccessDays?: string | null;
  courseDeviceLimit?: string | null;
  /// Страны и каналы продаж (слайс EG, ТЗ WPP 9.3). Пустой список стран читается как
  /// страна предприятия, а не «везде»; канал без отметки не принимается вовсе — «не
  /// знаю, как продаю» проверить нечем ни фактом точек, ни заявлением.
  sellCountries?: readonly string[];
  sellChannels?: readonly string[];
  /// Гарантия и возврат **продавца** (ТЗ WPP 12.6, слайс EJ). Гарантия производителя
  /// живёт в паспорте и эту не переопределяет — на карточке стоят обе. Возврат
  /// достраивает лестницу EI: страна → предложение → предприятие.
  warrantyMonths?: string | null;
  warrantyTerms?: string | null;
  returnDays?: string | null;
  returnPolicy?: string | null;
  /// Правила при отмене **со стороны исполнителя** (ТЗ WPP 12.6): обещание продавца
  /// покупателю. Своё поле, а не приписка к `cancelPolicy`: там правила для
  /// отменяющего покупателя, здесь обязательство отменяющего продавца.
  providerCancelTerms?: string | null;
  /// Согласие показать производителю свои продажи этого товара (ТЗ WPP 12.8, слайс EL).
  /// Выключено по умолчанию: выручка продавца — его коммерческая тайна (прецеденты BC и
  /// CN), и хозяину паспорта её никто не обещал.
  shareSalesWithOwner?: boolean;
  /// Принимает ли продавец оплату записи на входе (слайс IY). `undefined` — «не трогать»:
  /// форма цены на странице паспорта о нём не знает, и умолчание не должно затирать
  /// выбор, сделанный на экране создания занятия.
  payAtEntry?: boolean;
  /// Режим цены и его поля (ТЗ WPP 19.1, слайс ER). Пусто — фиксированная цена: так жили
  /// все предложения до слайса, и объявить их договорными задним числом значило бы
  /// придумать факт. Поля, которые режиму не нужны, отвергаются вслух, а не обрезаются
  /// молча (правило BK).
  priceMode?: string;
  priceTiers?: readonly { minQty: string; price: string; discountPercent: string }[];
  negotiateMinPrice?: string;
  negotiateReplyHours?: string;
  negotiateFromQty?: string;
  /// Что покупатель видит про остаток (ТЗ WPP раздел 7, слайс EX). Пусто — `BANDS`, то
  /// есть прежнее поведение BC. Порог «мало» пустой означает, что полосы «мало» нет
  /// вовсе, а не «мало это пять» (правило BD).
  stockVisibility?: string | null;
  stockLowQty?: string | null;
  /// Учёт партий (слайс EY). Включено — приход, расход и перемещение обязаны назвать
  /// партию, а касса продаёт из выбранной. Выключено — остаток без партий, как было.
  lotTracking?: boolean;
};

export type OfferValue = {
  price: number;
  currency: string;
  unit: string;
  cashbackPercent: number | null;
  referralPercent: number | null;
  taxPercent: number | null;
  onlineUrl: string | null;
  saleRules: string | null;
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
  /// Страны и каналы продаж (слайс EG). Разбирает их свой модуль: правило читают и форма
  /// предложения, и массовая загрузка, и прогон пересчёта доступности.
  sellCountries: string[];
  sellChannels: string[];
  warrantyMonths: number | null;
  warrantyTerms: string | null;
  returnDays: number | null;
  returnPolicy: string | null;
  providerCancelTerms: string | null;
  /// Согласие на показ продаж производителю (слайс EL).
  shareSalesWithOwner: boolean;
  /// Оплата на входе (слайс IY); `undefined` — поле не названо и не пишется.
  payAtEntry: boolean | undefined;
  /// Режим цены (слайс ER) и его поля. Ступени пишутся заменой всего набора: «добавить
  /// одну» и «переписать все» это две двери к одному числу (правило BI).
  priceMode: PriceMode;
  priceTiers: PriceTier[];
  negotiateMinPrice: number | null;
  negotiateReplyHours: number | null;
  negotiateFromQty: number | null;
  /// Видимость остатка и порог «мало» (слайс EX). Видимость — только показ: касса,
  /// фильтр карты и сверка остатков её не читают.
  stockVisibility: StockVisibility;
  stockLowQty: number | null;
  /// Учёт партий (слайс EY).
  lotTracking: boolean;
};

export type OfferReason =
  | "country_embargo"
  | "country_invalid"
  | "channels_empty"
  | "price_invalid"
  | "currency_invalid"
  | "unit_invalid"
  | "cashback_invalid"
  | "referral_invalid"
  | "tax_invalid"
  | "url_invalid"
  | "visits_invalid"
  | "valid_days_invalid"
  | "cancel_cutoff_invalid"
  | "warranty_invalid"
  | "return_invalid"
  | CourseTermsReason
  | LiveReason
  | PriceModeReason
  | StockVisibilityReason;

export function validateOffer(input: OfferInput): { ok: true; value: OfferValue } | { ok: false; reason: OfferReason } {
  const price = parseAmount(input.price);
  if (price === null) return { ok: false, reason: "price_invalid" };
  if (!(OFFER_CURRENCIES as readonly string[]).includes(input.currency)) {
    return { ok: false, reason: "currency_invalid" };
  }
  if (!(OFFER_UNITS as readonly string[]).includes(input.unit)) return { ok: false, reason: "unit_invalid" };

  // Ставки может не быть вовсе: не каждый продавец её обещает, и ноль здесь значит «нет».
  const raw = input.cashbackPercent.trim();
  let cashbackPercent: number | null = null;
  if (raw) {
    const parsed = parseAmount(raw);
    if (parsed === null || parsed < CASHBACK_MIN || parsed > CASHBACK_MAX) {
      return { ok: false, reason: "cashback_invalid" };
    }
    cashbackPercent = parsed;
  }

  // Ставку рекомендателю разбирает свой модуль: её читают форма предложения, форма
  // паспорта и дверь создания ссылки — три копии одного правила разошлись бы (AU).
  const referral = parseReferralRate(input.referralPercent ?? "");
  if (!referral.ok) return { ok: false, reason: "referral_invalid" };

  // Ставку налога разбирает свой модуль: правило одно и на предложение, и на кассу
  // (вторая копия разошлась бы с первой — болезнь списка локалей из уборки AU).
  const tax = parseTaxPercent(input.taxPercent ?? "");
  if (!tax.ok) return { ok: false, reason: "tax_invalid" };

  const onlineRaw = (input.onlineUrl ?? "").trim();
  const onlineUrl = onlineRaw ? safeHttpUrl(onlineRaw) : null;
  if (onlineRaw && !onlineUrl) return { ok: false, reason: "url_invalid" };

  const rules = (input.saleRules ?? "").trim();

  // Пределы абонемента живут в своём модуле и читаются отсюда импортом: второй список
  // чисел разошёлся бы с первым (болезнь списка локалей из уборки AU).
  const pass = validateOfferPass({
    visits: input.passVisits ?? "",
    validDays: input.passValidDays ?? "",
  });
  if (!pass.ok) return { ok: false, reason: pass.reason };

  // Трансляция (слайс DZ) — тем же приёмом: правило живёт в своём модуле, потому что его
  // читают и расписание, и кабинет записавшегося, и прогон напоминаний.
  const live = validateLive({
    platform: input.livePlatform ?? null,
    platformCustom: input.livePlatformCustom ?? null,
    url: input.liveUrl ?? null,
    opensMin: input.liveOpensMin ?? null,
  });
  if (!live.ok) return { ok: false, reason: live.reason };

  // Срок своевременной отмены (слайс EA). Он не запрещает отменить — отменить можно всегда
  // до начала (решение DI), — а помечает позднюю отмену снимком на записи и предупреждает
  // человека словами ещё до записи.
  const cutoffRaw = (input.cancelCutoffHours ?? "").trim();
  let cancelCutoffHours: number | null = null;
  if (cutoffRaw) {
    const parsed = Number(cutoffRaw);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > CANCEL_CUTOFF_MAX_HOURS) {
      return { ok: false, reason: "cancel_cutoff_invalid" };
    }
    cancelCutoffHours = parsed;
  }
  // Условия видеокурса (слайс EC): срок доступа и число устройств.
  const course = parseCourseTerms(input.courseAccessDays ?? "", input.courseDeviceLimit ?? "");
  if (!course.ok) return { ok: false, reason: course.reason };

  const policy = (input.cancelPolicy ?? "").trim();

  // Страны и каналы продаж (слайс EG, ТЗ WPP 9.3). Страна под комплексным эмбарго
  // отвергается **при вводе**: принять заявление, которое платформа всё равно не
  // исполнит, значило бы поставить обманку (правило BI).
  const scope = parseSellScope({ countries: input.sellCountries ?? [], channels: input.sellChannels ?? ["OFFLINE"] });
  if (!scope.ok) return { ok: false, reason: scope.reason };

  // Гарантия и возврат продавца (слайс EJ) — тем же модулем, которым их разбирают паспорт
  // и страновые условия: три копии одного правила разошлись бы в первый же день.
  const warranty = parseWarranty({ warrantyMonths: input.warrantyMonths, warrantyTerms: input.warrantyTerms });
  if (!warranty.ok) return { ok: false, reason: "warranty_invalid" };
  const returns = parseReturns({ returnDays: input.returnDays, returnPolicy: input.returnPolicy });
  if (!returns.ok) return { ok: false, reason: "return_invalid" };
  const providerCancel = (input.providerCancelTerms ?? "").trim();
  // Согласие на показ продаж производителю (слайс EL): отдельного отказа у него нет —
  // «нет» и есть умолчание.
  const shareSalesWithOwner = input.shareSalesWithOwner === true;

  // Режим цены (слайс ER) — своим модулем: его читают форма, витрина, касса и дверь
  // розничного торга, и четыре копии одного правила разошлись бы в первый же день.
  const priceMode = parsePriceMode({
    mode: input.priceMode ?? "FIXED",
    tiers: input.priceTiers ?? [],
    minPrice: input.negotiateMinPrice ?? "",
    replyHours: input.negotiateReplyHours ?? "",
    fromQty: input.negotiateFromQty ?? "",
  });
  if (!priceMode.ok) return { ok: false, reason: priceMode.reason };

  // Видимость остатка (слайс EX) — своим модулем: его читают форма, витрина, карточка
  // покупателя, публичное API и разметка для поисковиков.
  const stock = parseStockVisibility(input.stockVisibility, input.stockLowQty);
  if (!stock.ok) return { ok: false, reason: stock.reason };

  return {
    ok: true,
    value: {
      price,
      currency: input.currency,
      unit: input.unit,
      cashbackPercent,
      referralPercent: referral.value,
      taxPercent: tax.value,
      onlineUrl,
      saleRules: rules ? rules.slice(0, MAX_SALE_RULES) : null,
      passVisits: pass.value.visits,
      passValidDays: pass.value.validDays,
      passAppliesToProductId: (input.passAppliesToProductId ?? "").trim() || null,
      livePlatform: live.value.platform,
      livePlatformCustom: live.value.platformCustom,
      liveUrl: live.value.url,
      liveOpensMin: live.value.opensMin,
      cancelCutoffHours,
      cancelPolicy: policy ? policy.slice(0, MAX_CANCEL_POLICY) : null,
      courseAccessDays: course.terms.accessDays,
      courseDeviceLimit: course.terms.deviceLimit,
      sellCountries: scope.value.countries,
      sellChannels: scope.value.channels,
      warrantyMonths: warranty.value.warrantyMonths,
      warrantyTerms: warranty.value.warrantyTerms,
      returnDays: returns.value.returnDays,
      returnPolicy: returns.value.returnPolicy,
      providerCancelTerms: providerCancel ? providerCancel.slice(0, MAX_PROVIDER_CANCEL) : null,
      shareSalesWithOwner,
      payAtEntry: typeof input.payAtEntry === "boolean" ? input.payAtEntry : undefined,
      priceMode: priceMode.value.mode,
      priceTiers: priceMode.value.tiers,
      negotiateMinPrice: priceMode.value.negotiateMinPrice,
      negotiateReplyHours: priceMode.value.negotiateReplyHours,
      negotiateFromQty: priceMode.value.negotiateFromQty,
      stockVisibility: stock.value.visibility,
      stockLowQty: stock.value.lowQty,
      lotTracking: input.lotTracking === true,
    },
  };
}

/**
 * Предложение, которым можно торговать, условием запроса. Та же мысль, что `offerVisible`
 * ниже, только для `where`: правило одно, а условие — его ускорение. `recallHoldAt`
 * добавлен в слайсе DV: живой отзыв партии держит предложение, и это единственное
 * состояние паспорта, которое гасит торговлю.
 */
export const SELLABLE_OFFER = {
  status: "ACTIVE",
  recallHoldAt: null,
  accessRevokedAt: null,
  exportHoldAt: null,
  licenseHoldAt: null,
} as const;

/**
 * Предложение видно снаружи, когда живы все три: само предложение, предприятие и
 * паспорт. Своей модерации у предложения нет — его публикует уже залистованное
 * предприятие, а снимают те надзоры, которые в проекте уже есть.
 */
export function offerVisible(
  offer: {
    status: "ACTIVE" | "PAUSED";
    /**
     * Отзыв партии (слайс DV): торговля остановлена, пока он жив или пока продавец не
     * подтвердил проверку партий. Поле **обязательное**, а не опциональное: забытый
     * `select` тихо пропускал бы отозванную вещь на витрину, а должен падать на сборке
     * (то же правило, которым `canWrite` требует раздел).
     */
    recallHoldAt: Date | null;
    /**
     * Хозяин паспорта отозвал разрешение на продажу (слайс EF, ТЗ WPP 9.2). Второе
     * состояние, которое гасит торговлю, и тоже обязательное поле: забытый `select`
     * тихо пропускал бы отозванное предложение на витрину.
     */
    accessRevokedAt: Date | null;
    /**
     * Жёсткий фильтр платформы по странам (слайс EG, ТЗ WPP 9.3): ни одна объявленная
     * страна не разрешена, либо страна самого продавца под комплексным эмбарго. Третье
     * состояние, гасящее торговлю, и тоже обязательное поле — забытый `select` тихо
     * пропускал бы запрещённую продажу на витрину.
     */
    exportHoldAt: Date | null;
    /**
     * Ограниченная группа у паспорта и ни одной опубликованной лицензии у продавца
     * (слайс EH, ТЗ WPP 12.4). Четвёртое состояние, гасящее торговлю, и тоже обязательное
     * поле: забытый `select` тихо пропускал бы продажу алкоголя без лицензии на витрину.
     */
    licenseHoldAt: Date | null;
  },
  company: { status: "PENDING" | "APPROVED" | "REJECTED"; suspendedAt: Date | null; deletedAt: Date | null },
  product: {
    /** Черновик (пусто) наружу не идёт: цена вела бы на страницу, которой снаружи нет. */
    publishedAt: Date | null;
    suspendedAt: Date | null;
    deletedAt: Date | null;
    mergedIntoId: string | null;
  },
): boolean {
  if (offer.status !== "ACTIVE") return false;
  if (offer.recallHoldAt) return false;
  if (offer.accessRevokedAt) return false;
  if (offer.exportHoldAt) return false;
  if (offer.licenseHoldAt) return false;
  if (company.status !== "APPROVED" || company.suspendedAt || company.deletedAt) return false;
  if (!product.publishedAt) return false;
  if (product.suspendedAt || product.deletedAt || product.mergedIntoId) return false;
  return true;
}

/**
 * Покупателю показывается наличие, а не число: точный остаток — коммерческая тайна
 * продавца и к тому же заявление, которого мы не проверяли. Отрицательный остаток
 * «в наличии» не значит — это разбор, а не товар на полке.
 */
export function availabilityOf(balances: readonly { qty: number }[]): boolean {
  return balances.some((b) => b.qty > 0);
}
