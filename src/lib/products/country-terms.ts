/**
 * Цены и условия предложения по странам (ТЗ WPP 12.5), слайс EI — чистые правила, без
 * Prisma. Спека `docs/superpowers/specs/2026-12-07-wpp-country-terms-design.md`.
 *
 * Строка условий **переопределяет** предложение на одну страну, а не заменяет его:
 * пустое поле означает «как у предложения», а не ноль (прецеденты — пустая ставка
 * кэшбэка в BD и `passVisits = null` в DJ). Поэтому хранится только названное, а
 * действующие условия считает одна функция `offerTermsFor`: её читают блок цены
 * карточки, раздел «Где взять», касса и форма кабинета — вторая копия правила
 * разошлась бы с первой (живой прогон BX уже показал цену двух сборок одной витрины).
 */
import { CASHBACK_MAX, CASHBACK_MIN, OFFER_CURRENCIES, parseAmount } from "@/lib/products/offers-rules";
import { parseTaxPercent } from "@/lib/tax/vat";
import { isCountryCode } from "@/lib/export-control/rules";
import { parseWarranty, sellerReturns, sellerWarranty } from "@/lib/products/warranty";

/** Сторожа, а не нормы. */
export const MAX_DELIVERY_DAYS = 365;
export const MAX_DELIVERY_NOTE = 600;
export const MAX_RETURN_DAYS = 3650;
export const MAX_RETURN_POLICY = 2000;
/** Больше стран в одном предложении — не торговля, а опечатка в импорте. */
export const MAX_COUNTRY_TERMS = 60;

/** Cookie выбора страны покупателем: год, ставит браузер (приём возрастной заслонки EH). */
export const BUYER_COUNTRY_COOKIE = "trn_country";

export type CountryTermsInput = {
  country: string;
  /** Цена и валюта задаются вместе: цена без валюты — число неизвестно в чём. */
  price?: string | null;
  currency?: string | null;
  taxPercent?: string | null;
  cashbackPercent?: string | null;
  deliveryDays?: string | null;
  deliveryNote?: string | null;
  returnDays?: string | null;
  returnPolicy?: string | null;
  /** Гарантия продавца в этой стране (слайс EJ): законные сроки различаются по странам. */
  warrantyMonths?: string | null;
  warrantyTerms?: string | null;
};

export type CountryTermsValue = {
  country: string;
  price: number | null;
  currency: string | null;
  taxPercent: number | null;
  cashbackPercent: number | null;
  deliveryDays: number | null;
  deliveryNote: string | null;
  returnDays: number | null;
  returnPolicy: string | null;
  warrantyMonths: number | null;
  warrantyTerms: string | null;
};

export type CountryTermsReason =
  | "country_invalid"
  | "country_not_offered"
  | "price_invalid"
  | "currency_invalid"
  | "tax_invalid"
  | "cashback_invalid"
  | "delivery_invalid"
  | "return_invalid"
  | "warranty_invalid"
  | "terms_empty";

function text(raw: string | null | undefined, max: number): string | null {
  const t = (raw ?? "").trim();
  return t ? t.slice(0, max) : null;
}

function wholeNumber(raw: string | null | undefined, max: number): { ok: true; value: number | null } | { ok: false } {
  const t = (raw ?? "").trim();
  if (!t) return { ok: true, value: null };
  const n = Number(t);
  if (!Number.isInteger(n) || n < 0 || n > max) return { ok: false };
  return { ok: true, value: n };
}

/**
 * Разбор строки условий. `allowed` — объявленные страны предложения
 * (`effectiveSellCountries`, EG): условия для страны, куда продавец не продаёт, это
 * обманка, и отвергаются они **вслух** (правило BI).
 *
 * Строка без единого заполненного поля отвергается (`terms_empty`): она ничего не
 * меняет, а на экране читалась бы как «в этой стране условия особые».
 */
export function parseCountryTerms(
  input: CountryTermsInput,
  allowed: readonly string[],
): { ok: true; value: CountryTermsValue } | { ok: false; reason: CountryTermsReason } {
  if (!isCountryCode(input.country)) return { ok: false, reason: "country_invalid" };
  const country = input.country.trim().toUpperCase();
  if (!allowed.map((c) => c.trim().toUpperCase()).includes(country)) {
    return { ok: false, reason: "country_not_offered" };
  }

  const priceRaw = (input.price ?? "").trim();
  const currencyRaw = (input.currency ?? "").trim().toUpperCase();
  let price: number | null = null;
  let currency: string | null = null;
  if (priceRaw) {
    const parsed = parseAmount(priceRaw);
    if (parsed === null) return { ok: false, reason: "price_invalid" };
    if (!(OFFER_CURRENCIES as readonly string[]).includes(currencyRaw)) {
      return { ok: false, reason: "currency_invalid" };
    }
    price = parsed;
    currency = currencyRaw;
  }

  const tax = parseTaxPercent(input.taxPercent ?? "");
  if (!tax.ok) return { ok: false, reason: "tax_invalid" };

  const cashbackRaw = (input.cashbackPercent ?? "").trim();
  let cashbackPercent: number | null = null;
  if (cashbackRaw) {
    const parsed = parseAmount(cashbackRaw);
    if (parsed === null || parsed < CASHBACK_MIN || parsed > CASHBACK_MAX) {
      return { ok: false, reason: "cashback_invalid" };
    }
    cashbackPercent = parsed;
  }

  const delivery = wholeNumber(input.deliveryDays, MAX_DELIVERY_DAYS);
  if (!delivery.ok) return { ok: false, reason: "delivery_invalid" };
  const ret = wholeNumber(input.returnDays, MAX_RETURN_DAYS);
  if (!ret.ok) return { ok: false, reason: "return_invalid" };

  // Гарантия по стране (слайс EJ) — тем же разбором, что у паспорта и предложения.
  const warranty = parseWarranty({ warrantyMonths: input.warrantyMonths, warrantyTerms: input.warrantyTerms });
  if (!warranty.ok) return { ok: false, reason: "warranty_invalid" };

  const value: CountryTermsValue = {
    country,
    price,
    currency,
    taxPercent: tax.value,
    cashbackPercent,
    deliveryDays: delivery.value,
    deliveryNote: text(input.deliveryNote, MAX_DELIVERY_NOTE),
    returnDays: ret.value,
    returnPolicy: text(input.returnPolicy, MAX_RETURN_POLICY),
    warrantyMonths: warranty.value.warrantyMonths,
    warrantyTerms: warranty.value.warrantyTerms,
  };
  const named =
    value.price !== null ||
    value.taxPercent !== null ||
    value.cashbackPercent !== null ||
    value.deliveryDays !== null ||
    value.deliveryNote !== null ||
    value.returnDays !== null ||
    value.returnPolicy !== null ||
    value.warrantyMonths !== null ||
    value.warrantyTerms !== null;
  if (!named) return { ok: false, reason: "terms_empty" };
  return { ok: true, value };
}

/** Строка условий, как она лежит в базе (числа уже обычные, не Decimal). */
export type CountryTermsRow = {
  country: string;
  price: number | null;
  currency: string | null;
  taxPercent: number | null;
  cashbackPercent: number | null;
  deliveryDays: number | null;
  deliveryNote: string | null;
  returnDays: number | null;
  returnPolicy: string | null;
  warrantyMonths: number | null;
  warrantyTerms: string | null;
};

export type OfferBaseTerms = {
  price: number;
  currency: string;
  taxPercent: number | null;
  /**
   * Ставка **самого предложения**, а не действующая: лестницу «товар → категория →
   * предприятие» считает `effectiveCashback` (BD), и страна лишь подменяет первую
   * ступень. Второй лестницы не заводим.
   */
  cashbackPercent: number | null;
  /**
   * Гарантия и возврат продавца на уровне предложения (слайс EJ). Возврат предприятия
   * остаётся третьей ступенью лестницы и приходит отдельным параметром.
   */
  warrantyMonths: number | null;
  warrantyTerms: string | null;
  returnDays: number | null;
  returnPolicy: string | null;
};

export type EffectiveTerms = {
  country: string | null;
  price: number;
  currency: string;
  taxPercent: number | null;
  cashbackPercent: number | null;
  deliveryDays: number | null;
  deliveryNote: string | null;
  returnDays: number | null;
  returnPolicy: string | null;
  /** Гарантия продавца: страна сильнее предложения (слайс EJ). */
  warrantyMonths: number | null;
  warrantyTerms: string | null;
  warrantyFromCountry: boolean;
  /** Откуда взят возврат — страна, предложение или предприятие; `null` — нигде не назван. */
  returnSource: "country" | "offer" | "company" | null;
  /** Нашлась ли строка условий этой страны (экран говорит это словами, а не молчит). */
  hasCountryTerms: boolean;
  /** Что именно взято у страны — чтобы подписать строку, а не выдать за общее условие. */
  priceFromCountry: boolean;
  returnFromCountry: boolean;
};

/**
 * Действующие условия предложения в стране. Страны нет или строки под неё нет — условия
 * предложения как есть; тогда `country` остаётся прежним (покупатель видит, для какой
 * страны смотрит), а `hasCountryTerms` говорит, что особых условий продавец не назвал.
 *
 * Возврат — лестница из трёх ступеней (слайс EJ): страна → предложение → предприятие
 * (`companyReturn`). Гарантия продавца — из двух: страна → предложение; гарантия
 * производителя живёт в паспорте и ничего здесь не переопределяет.
 */
export function offerTermsFor(input: {
  base: OfferBaseTerms;
  terms: readonly CountryTermsRow[];
  country: string | null;
  companyReturn?: { days: number | null; policy: string | null };
}): EffectiveTerms {
  const code = (input.country ?? "").trim().toUpperCase() || null;
  const row = code ? (input.terms.find((t) => t.country.trim().toUpperCase() === code) ?? null) : null;
  const companyReturn = input.companyReturn ?? { days: null, policy: null };
  const priceFromCountry = row?.price !== null && row?.price !== undefined && Boolean(row?.currency);
  // Гарантия и возврат — лестницей из своего модуля (слайс EJ): возврат достроен до трёх
  // ступеней (страна → предложение → предприятие), гарантия — до двух.
  const warranty = sellerWarranty({
    offer: { months: input.base.warrantyMonths, terms: input.base.warrantyTerms },
    country: row ? { months: row.warrantyMonths, terms: row.warrantyTerms } : null,
  });
  const returns = sellerReturns({
    country: row ? { days: row.returnDays, policy: row.returnPolicy } : null,
    offer: { days: input.base.returnDays, policy: input.base.returnPolicy },
    company: companyReturn,
  });
  const returnFromCountry = returns.source === "country";
  return {
    country: code,
    price: priceFromCountry ? (row?.price as number) : input.base.price,
    currency: priceFromCountry ? (row?.currency as string) : input.base.currency,
    taxPercent: row?.taxPercent ?? input.base.taxPercent,
    cashbackPercent: row?.cashbackPercent ?? input.base.cashbackPercent,
    deliveryDays: row?.deliveryDays ?? null,
    deliveryNote: row?.deliveryNote ?? null,
    returnDays: returns.days,
    returnPolicy: returns.policy,
    returnSource: returns.source,
    warrantyMonths: warranty.months,
    warrantyTerms: warranty.terms,
    warrantyFromCountry: warranty.fromCountry,
    hasCountryTerms: Boolean(row),
    priceFromCountry,
    returnFromCountry,
  };
}

/**
 * Страна, для которой показываем условия. Гео-IP базы в проекте нет, страны доставки
 * покупателя в данных нет (решения DR и EG), а язык страной не является («en» — где?),
 * поэтому это **выбор человека** с запасным вариантом из данных продавца:
 * cookie → первая страна ведущего предложения → страна его предприятия → ничего.
 */
export function pickBuyerCountry(input: {
  cookie?: string | null;
  asked?: string | null;
  /** Ведущее предложение: его страны продаж и страна предприятия (EG). */
  leadCountries?: readonly string[];
  leadCompanyCountry?: string | null;
}): string | null {
  for (const candidate of [input.asked, input.cookie]) {
    const code = (candidate ?? "").trim().toUpperCase();
    if (code && isCountryCode(code)) return code;
  }
  const first = (input.leadCountries ?? []).find((c) => isCountryCode(c));
  if (first) return first.trim().toUpperCase();
  const own = (input.leadCompanyCountry ?? "").trim().toUpperCase();
  return own && isCountryCode(own) ? own : null;
}

/** Продаёт ли продавец в эту страну. Страна не выбрана — вопрос не задан, значит да. */
export function sellsToCountry(countries: readonly string[], country: string | null): boolean {
  if (!country) return true;
  const code = country.trim().toUpperCase();
  if (countries.length === 0) return true;
  return countries.map((c) => c.trim().toUpperCase()).includes(code);
}

/**
 * Сперва те, кто продаёт в выбранную страну. Скрывать остальных нельзя: страны —
 * заявление продавца (EG), а пустой раздел при неверном выборе читался бы как «никто не
 * продаёт». Устойчиво: внутри групп порядок сохраняется, иначе ведущая цена менялась бы
 * от перезагрузки (правило `orderOffers` в DS).
 */
export function orderByCountry<T extends { sellCountries: string[] }>(rows: T[], country: string | null): T[] {
  if (!country) return rows;
  const near = rows.filter((r) => sellsToCountry(r.sellCountries, country));
  if (near.length === 0 || near.length === rows.length) return rows;
  return [...near, ...rows.filter((r) => !sellsToCountry(r.sellCountries, country))];
}
