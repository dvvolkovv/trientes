/**
 * Настройки политики паспорта (ТЗ WPP 19.2), слайс ES — чистые правила, без Prisma.
 * Спека `docs/superpowers/specs/2026-12-08-wpp-policy-templates-design.md`.
 *
 * Политика **заполняет** поля паспорта и предложения, а не становится вторым их автором
 * (правило BI): значение остаётся в своём поле, и охранники, которые его читают, работают
 * как прежде. Поэтому каждое поле тут — умолчание уже существующего поля, а не новое
 * свойство товара.
 *
 * Единственное, что политика делает действием, — **предел**: диапазон кэшбэка и запрет
 * кэшбэка, которыми владелец ограничивает своих же сотрудников («нижний уровень уточняет
 * верхний только в разрешённых пределах»). Пределы читает единственная дверь записи
 * предложения (`writeOffer`, слайс EN), поэтому мимо них не пройдут ни форма, ни мастер,
 * ни массовая загрузка DU, ни ключ API.
 *
 * Числа и списки сюда не переписываются, а импортируются из тех же модулей, которыми
 * проверяются сами поля: второй набор чисел разошёлся бы с первым (болезнь своей копии
 * списка локалей из уборки AU).
 */
import { SUPPORTED_LOCALES, type Locale } from "@/lib/locales";
import {
  STOCK_LOW_MAX,
  STOCK_VISIBILITIES,
  type StockVisibility,
} from "@/lib/products/stock-visibility";
import { isProductCategory } from "@/lib/products/categories";
import { OFFER_CURRENCIES, CASHBACK_MIN, CASHBACK_MAX } from "@/lib/products/offers-rules";
import {
  isPriceMode,
  REPLY_HOURS_MAX,
  TIER_DISCOUNT_MIN as SALE_DISCOUNT_MIN,
  TIER_DISCOUNT_MAX as SALE_DISCOUNT_MAX,
  type PriceMode,
} from "@/lib/products/price-modes";
import { parseReturns, parseWarranty, MAX_WARRANTY_MONTHS, MAX_WARRANTY_TERMS } from "@/lib/products/warranty";
import { MAX_RETURN_DAYS, MAX_RETURN_POLICY } from "@/lib/products/country-terms";
import { CANCEL_CUTOFF_MAX_HOURS } from "@/lib/classes/rules";
import {
  EXPORT_CLASSES,
  MAX_BUYER_AGE,
  MAX_COUNTRIES,
  MAX_EXPORT_CODES,
  MIN_BUYER_AGE,
  cleanCountryList,
  isExportClass,
  type ExportClass,
} from "@/lib/export-control/rules";

export const SELLER_ACCESS_MODES = ["OPEN", "ON_REQUEST", "AUTHORIZED"] as const;
export type SellerAccessMode = (typeof SELLER_ACCESS_MODES)[number];

export function isSellerAccessMode(raw: unknown): raw is SellerAccessMode {
  return typeof raw === "string" && (SELLER_ACCESS_MODES as readonly string[]).includes(raw);
}

/** Сторож имени: своё имя шаблона показывается как есть и не переводится. */
export const MAX_POLICY_NAME = 60;
/** Шаблонов на предприятие. Сторож, а не норма: политик у живой организации единицы. */
export const MAX_POLICY_TEMPLATES = 20;

/**
 * Что настраивает политика. Все поля необязательны, и **отсутствие поля — это «не
 * названо»**, а не ноль и не «нет» (прецеденты BD «пустое поле снимает ставку» и DJ
 * «безлимит — `null`, а не ноль»): шаблон, молчащий о гарантии, просто её не подставляет.
 */
export type PolicySettings = {
  /** Доступ продавцов к новому паспорту (слайс EF). */
  sellerAccess?: SellerAccessMode;

  /** Экспортный блок нового паспорта (слайс EG). */
  exportClass?: ExportClass;
  exportCodes?: string;
  exportBannedCountries?: string[];
  exportReviewCountries?: string[];
  exportRequiresLicense?: boolean;
  exportRequiresKyc?: boolean;
  exportRequiresEndUse?: boolean;
  exportMinAge?: number;

  /** Исходный язык паспорта (ТЗ 13.2 — только он: переводов в проекте нет, решение BB). */
  language?: Locale;

  /**
   * Умолчание видимости остатка у новых предложений (ТЗ WPP раздел 7, слайс EX). ES
   * сознательно не завёл этого поля («у паспорта полей видимости нет вовсе»), потому что
   * самой видимости в проекте не было; теперь она есть, и умолчание ей принадлежит.
   * Предела тут нет: сколько своего товара раскрывать покупателю — дело продавца, а не
   * производителя (в отличие от кэшбэка, который обещают деньгами).
   */
  stockVisibility?: StockVisibility;
  stockLowQty?: number;

  /** Умолчания предложения: режим цены, валюта, срок ответа на торг (слайс ER). */
  priceMode?: PriceMode;
  currency?: string;
  negotiateReplyHours?: number;

  /** Кэшбэк: умолчание ставки и **пределы** (ТЗ: «разрешён ли, диапазон»). */
  cashbackPercent?: number;
  cashbackAllowed?: boolean;
  cashbackMin?: number;
  cashbackMax?: number;

  /**
   * Предел скидки акции продавца (ТЗ WPP 25.1: «пределы задаёт производитель в политиках
   * паспорта — допустимый диапазон кэшбэка и скидки»), слайс EU. Не названо — предела нет:
   * молчание политики запретом не является (правило BD). Нижней границы у скидки нет —
   * мелкая скидка никого не обижает, а запрещать её незачем.
   */
  saleDiscountMax?: number;

  /** Возврат, гарантия, отмена записи (слайсы EJ, EA). */
  returnDays?: number;
  returnPolicy?: string;
  warrantyMonths?: number;
  warrantyTerms?: string;
  cancelCutoffHours?: number;
};

export type PolicyReason =
  | "name_required"
  | "settings_empty"
  | "seller_access_invalid"
  | "export_class_invalid"
  | "export_age_invalid"
  | "country_overlap"
  | "language_invalid"
  | "stock_visibility_invalid"
  | "price_mode_invalid"
  | "currency_invalid"
  | "reply_hours_invalid"
  | "cashback_invalid"
  | "cashback_range_invalid"
  | "sale_discount_invalid"
  | "warranty_invalid"
  | "return_invalid"
  | "cancel_cutoff_invalid"
  | "category_invalid";

const bad = (reason: PolicyReason) => ({ ok: false as const, reason });

function intOrNull(raw: unknown, min: number, max: number): number | null | "bad" {
  if (raw === undefined || raw === null || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isInteger(n) || n < min || n > max) return "bad";
  return n;
}

function numOrNull(raw: unknown, min: number, max: number): number | null | "bad" {
  if (raw === undefined || raw === null || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(String(raw).trim().replace(",", "."));
  if (!Number.isFinite(n) || n < min || n > max) return "bad";
  return Math.round(n * 100) / 100;
}

function text(raw: unknown, max: number): string | null {
  const t = typeof raw === "string" ? raw.trim() : "";
  return t ? t.slice(0, max) : null;
}

export type PolicyInput = {
  name?: unknown;
  settings?: unknown;
  isDefault?: unknown;
  categories?: unknown;
};

export type PolicyValue = {
  name: string;
  settings: PolicySettings;
  isDefault: boolean;
  categories: string[];
};

/**
 * Разбор формы шаблона. Отказ говорит код, а не «не удалось сохранить» (правило AS):
 * человек, которому не назвали причину, нажимает кнопку снова.
 */
export function parsePolicy(input: PolicyInput):
  | { ok: true; value: PolicyValue }
  | { ok: false; reason: PolicyReason } {
  const name = text(input.name, MAX_POLICY_NAME);
  if (!name) return bad("name_required");

  const raw = (input.settings ?? {}) as Record<string, unknown>;
  const s: PolicySettings = {};

  if (raw.sellerAccess !== undefined && raw.sellerAccess !== "") {
    if (!isSellerAccessMode(raw.sellerAccess)) return bad("seller_access_invalid");
    s.sellerAccess = raw.sellerAccess;
  }

  if (raw.exportClass !== undefined && raw.exportClass !== "") {
    if (!isExportClass(raw.exportClass)) return bad("export_class_invalid");
    s.exportClass = raw.exportClass;
  }
  const codes = text(raw.exportCodes, MAX_EXPORT_CODES);
  if (codes) s.exportCodes = codes;
  const banned = cleanCountryList(raw.exportBannedCountries).slice(0, MAX_COUNTRIES);
  const review = cleanCountryList(raw.exportReviewCountries).slice(0, MAX_COUNTRIES);
  // Страна разом в «запрещённых» и «с согласованием» — два разных ответа на один вопрос,
  // и молча выбрать один значило бы решить за производителя (правило EG).
  if (banned.some((c) => review.includes(c))) return bad("country_overlap");
  if (banned.length) s.exportBannedCountries = banned;
  if (review.length) s.exportReviewCountries = review;
  if (raw.exportRequiresLicense === true) s.exportRequiresLicense = true;
  if (raw.exportRequiresKyc === true) s.exportRequiresKyc = true;
  if (raw.exportRequiresEndUse === true) s.exportRequiresEndUse = true;
  const age = intOrNull(raw.exportMinAge, MIN_BUYER_AGE, MAX_BUYER_AGE);
  if (age === "bad") return bad("export_age_invalid");
  if (age !== null) s.exportMinAge = age;

  if (raw.language !== undefined && raw.language !== "") {
    if (!(SUPPORTED_LOCALES as readonly string[]).includes(String(raw.language))) {
      return bad("language_invalid");
    }
    s.language = String(raw.language) as Locale;
  }

  // Видимость остатка (слайс EX): уровень и порог «мало» для новых предложений.
  if (raw.stockVisibility !== undefined && raw.stockVisibility !== "") {
    if (!(STOCK_VISIBILITIES as readonly string[]).includes(String(raw.stockVisibility))) {
      return bad("stock_visibility_invalid");
    }
    s.stockVisibility = String(raw.stockVisibility) as StockVisibility;
  }
  const low = numOrNull(raw.stockLowQty, 0.01, STOCK_LOW_MAX);
  if (low === "bad") return bad("stock_visibility_invalid");
  if (low !== null) s.stockLowQty = low;

  if (raw.priceMode !== undefined && raw.priceMode !== "") {
    if (!isPriceMode(raw.priceMode)) return bad("price_mode_invalid");
    s.priceMode = raw.priceMode;
  }
  if (raw.currency !== undefined && raw.currency !== "") {
    if (!(OFFER_CURRENCIES as readonly string[]).includes(String(raw.currency))) {
      return bad("currency_invalid");
    }
    s.currency = String(raw.currency);
  }
  const reply = intOrNull(raw.negotiateReplyHours, 1, REPLY_HOURS_MAX);
  if (reply === "bad") return bad("reply_hours_invalid");
  if (reply !== null) s.negotiateReplyHours = reply;

  // Кэшбэк. «Запрещён» — это явное `false`, а не отсутствие поля: отсутствие значит
  // «политика об этом молчит», и запрет по молчанию был бы запретом, которого никто не
  // объявлял.
  if (raw.cashbackAllowed === false) s.cashbackAllowed = false;
  const cb = numOrNull(raw.cashbackPercent, CASHBACK_MIN, CASHBACK_MAX);
  if (cb === "bad") return bad("cashback_invalid");
  if (cb !== null) s.cashbackPercent = cb;
  const cbMin = numOrNull(raw.cashbackMin, CASHBACK_MIN, CASHBACK_MAX);
  const cbMax = numOrNull(raw.cashbackMax, CASHBACK_MIN, CASHBACK_MAX);
  if (cbMin === "bad" || cbMax === "bad") return bad("cashback_range_invalid");
  if (cbMin !== null && cbMax !== null && cbMin > cbMax) return bad("cashback_range_invalid");
  if (cbMin !== null) s.cashbackMin = cbMin;
  if (cbMax !== null) s.cashbackMax = cbMax;
  // Умолчание вне своего же предела — обманка: предложение, заведённое по этому шаблону,
  // не сохранилось бы ни разу (правило BI «обманка хуже отказа»).
  if (s.cashbackPercent !== undefined) {
    if (s.cashbackAllowed === false) return bad("cashback_range_invalid");
    if (cbMin !== null && s.cashbackPercent < cbMin) return bad("cashback_range_invalid");
    if (cbMax !== null && s.cashbackPercent > cbMax) return bad("cashback_range_invalid");
  }

  // Предел скидки акции (ТЗ 25.1), слайс EU. Числа берём из тех же границ, которыми
  // проверяется скидка ступени: второй набор разошёлся бы с первым.
  const saleMax = numOrNull(raw.saleDiscountMax, SALE_DISCOUNT_MIN, SALE_DISCOUNT_MAX);
  if (saleMax === "bad") return bad("sale_discount_invalid");
  if (saleMax !== null) s.saleDiscountMax = saleMax;

  // Гарантия и возврат — тем же модулем, которым их разбирают паспорт, предложение и
  // страновые условия: четвёртая копия правила разошлась бы с остальными.
  const warranty = parseWarranty({
    warrantyMonths: raw.warrantyMonths === undefined ? "" : String(raw.warrantyMonths ?? ""),
    warrantyTerms: typeof raw.warrantyTerms === "string" ? raw.warrantyTerms : "",
  });
  if (!warranty.ok) return bad("warranty_invalid");
  if (warranty.value.warrantyMonths !== null) s.warrantyMonths = warranty.value.warrantyMonths;
  if (warranty.value.warrantyTerms !== null) s.warrantyTerms = warranty.value.warrantyTerms;

  const returns = parseReturns({
    returnDays: raw.returnDays === undefined ? "" : String(raw.returnDays ?? ""),
    returnPolicy: typeof raw.returnPolicy === "string" ? raw.returnPolicy : "",
  });
  if (!returns.ok) return bad("return_invalid");
  if (returns.value.returnDays !== null) s.returnDays = returns.value.returnDays;
  if (returns.value.returnPolicy !== null) s.returnPolicy = returns.value.returnPolicy;

  const cutoff = intOrNull(raw.cancelCutoffHours, 1, CANCEL_CUTOFF_MAX_HOURS);
  if (cutoff === "bad") return bad("cancel_cutoff_invalid");
  if (cutoff !== null) s.cancelCutoffHours = cutoff;

  // Шаблон без единой настройки — не политика: он ничего не заполняет и ничего не
  // ограничивает (та же мысль, что `permissions_empty` у роли в BE).
  if (Object.keys(s).length === 0) return bad("settings_empty");

  const cats = Array.isArray(input.categories) ? input.categories.map((c) => String(c)) : [];
  for (const c of cats) if (!isProductCategory(c)) return bad("category_invalid");

  return {
    ok: true,
    value: {
      name,
      settings: s,
      isDefault: input.isDefault === true,
      categories: Array.from(new Set(cats)),
    },
  };
}

/** Чтение записанных настроек: негодная строка читается как пустая политика, а не падает. */
export function readSettings(raw: unknown): PolicySettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const parsed = parsePolicy({ name: "x", settings: raw });
  return parsed.ok ? parsed.value.settings : {};
}

export type SaleLimits = {
  /** Потолок скидки акции в процентах. `null` — предела нет. */
  discountMax: number | null;
  /** Пределы повышенного кэшбэка — те же, что у ставки предложения: обещание одно. */
  cashback: CashbackLimits;
};

/**
 * Пределы акции продавца (слайс EU). Своего набора чисел не заводим: кэшбэк акции — тот
 * же кэшбэк, и второй предел рядом с первым разошёлся бы с ним (болезнь своей копии
 * списка локалей из уборки AU).
 */
export function saleLimits(s: PolicySettings | null): SaleLimits {
  return { discountMax: s?.saleDiscountMax ?? null, cashback: cashbackLimits(s) };
}

/**
 * Строжайшее из двух. Акцию ограничивают **двое**: производитель политикой паспорта
 * (ТЗ 25.1) и само предприятие — своим сотрудникам (ES). Берём пересечение: иначе либо
 * продавец обходил бы предел производителя, либо производитель снимал бы ограничение,
 * которое владелец магазина поставил своему маркетологу.
 */
export function strictestSaleLimits(a: SaleLimits, b: SaleLimits): SaleLimits {
  const minOrNull = (x: number | null, y: number | null) =>
    x === null ? y : y === null ? x : Math.min(x, y);
  const maxOrNull = (x: number | null, y: number | null) =>
    x === null ? y : y === null ? x : Math.max(x, y);
  return {
    discountMax: minOrNull(a.discountMax, b.discountMax),
    cashback: {
      allowed: a.cashback.allowed && b.cashback.allowed,
      // Нижняя граница — самая высокая из двух, верхняя — самая низкая: пересечение.
      min: maxOrNull(a.cashback.min, b.cashback.min),
      max: minOrNull(a.cashback.max, b.cashback.max),
    },
  };
}

export type CashbackLimits = {
  allowed: boolean;
  min: number | null;
  max: number | null;
};

export function cashbackLimits(s: PolicySettings | null): CashbackLimits {
  return {
    allowed: s?.cashbackAllowed !== false,
    min: s?.cashbackMin ?? null,
    max: s?.cashbackMax ?? null,
  };
}

export type LimitVerdict = { ok: true } | { ok: false; reason: "cashback_forbidden" | "cashback_out_of_range" };

/**
 * Держит ли предел ставку предложения.
 *
 * Проверяется **только меняющееся** значение: сузил владелец вилку до десяти процентов, а
 * у живого предложения стоит тридцать — продавец обязан остаться способным поправить
 * цену. Это и есть требование ТЗ «действующие договоры сохраняются до окончания срока»:
 * прежнее число остаётся, пока его не меняют.
 */
export function cashbackWithinLimits(
  next: number | null,
  prev: number | null,
  limits: CashbackLimits,
): LimitVerdict {
  if (next === prev) return { ok: true };
  if (next === null) return { ok: true };
  if (!limits.allowed) return { ok: false, reason: "cashback_forbidden" };
  if (limits.min !== null && next < limits.min) return { ok: false, reason: "cashback_out_of_range" };
  if (limits.max !== null && next > limits.max) return { ok: false, reason: "cashback_out_of_range" };
  return { ok: true };
}

export const POLICY_FIELD_LIMITS = {
  MAX_WARRANTY_MONTHS,
  MAX_WARRANTY_TERMS,
  MAX_RETURN_DAYS,
  MAX_RETURN_POLICY,
  CANCEL_CUTOFF_MAX_HOURS,
  REPLY_HOURS_MAX,
  CASHBACK_MIN,
  CASHBACK_MAX,
  EXPORT_CLASSES,
  SALE_DISCOUNT_MIN,
  SALE_DISCOUNT_MAX,
};
