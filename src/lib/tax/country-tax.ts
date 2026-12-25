/**
 * Налоговая часть странового профиля — чистые правила, без Prisma (ТЗ часть 3, «Налоговый
 * профиль по стране и виду деятельности»; слайс HA).
 *
 * Главное решение осталось прежним (DR): **налоговое право мы не исполняем**. Профиль
 * страны — закладки, которые администратор платформы заполняет вместе с налоговым
 * консультантом страны, а продавец проверяет и подтверждает. Поэтому ни одно поле отсюда
 * ничего не гасит, ставок не переписывает и чеков не меняет; расхождение заявленного со
 * ставкой профиля помечается словами — ровно то, что ТЗ называет нестыковкой.
 *
 * Второе решение: **ставка привязана к виду деятельности** (`BUSINESS_ACTIVITIES`, GS), а
 * не к категории каталога. Вид деятельности владелец уже выбрал, и он уже решает состав
 * кабинета; вторая ось «категория товара → ставка» была бы вторым классификатором того же
 * (правило BI). Товарную точность продавец ставит руками на предложении.
 */
import { BUSINESS_ACTIVITIES, type BusinessActivity } from "@/lib/modules/registry";
import { COUNTRY_TAX_HINTS, countryTaxHint, parseTaxPercent, type TaxRegime } from "@/lib/tax/vat";

/** Вид учёта: простой учёт доходов и расходов или двойная запись с годовым балансом. */
export const BOOKKEEPING_KINDS = ["SIMPLE", "DOUBLE"] as const;
export type BookkeepingKind = (typeof BOOKKEEPING_KINDS)[number];

/** Период декларации по НДС. `NONE` — страна её не требует у этого режима. */
export const VAT_FILINGS = ["MONTHLY", "QUARTERLY", "ANNUAL", "NONE"] as const;
export type VatFiling = (typeof VAT_FILINGS)[number];

/**
 * Обязательные поля чека и счёта — закрытый реестр ключей: словам нужны тринадцать языков,
 * а строка из базы вышла бы на экран пустой (развилка DX). Это **перечень для продавца**;
 * сам чек он не меняет — чего нет в данных, мы не обещаем (правило BE).
 */
export const RECEIPT_FIELDS = [
  "sellerName",
  "sellerAddress",
  "sellerTaxNumber",
  "receiptNumber",
  "issuedAt",
  "lines",
  "netByRate",
  "taxByRate",
  "grossTotal",
  "buyerOnRequest",
  "signature",
] as const;
export type ReceiptField = (typeof RECEIPT_FIELDS)[number];

/** Ставка профиля. Пустой список видов — общая ставка страны (стандартная или нулевая). */
export type CountryTaxRate = { percent: number; activities: BusinessActivity[] };

export type CountryTaxData = {
  taxRates: CountryTaxRate[];
  taxRegimeSuggested: TaxRegime | null;
  taxCurrency: string | null;
  smallBusinessLimit: number | null;
  smallBusinessNote: string | null;
  ossLimit: number | null;
  cashRegisterLimit: number | null;
  bookkeeping: BookkeepingKind | null;
  bookkeepingLimit: number | null;
  vatFiling: VatFiling | null;
  filingNote: string | null;
  receiptFields: ReceiptField[];
  taxReviewedOn: Date | null;
  taxReviewedNote: string | null;
};

export type CountryTaxReason =
  | "rate_invalid"
  | "rate_duplicate"
  | "activity_invalid"
  | "regime_invalid"
  | "currency_invalid"
  | "limit_invalid"
  | "bookkeeping_invalid"
  | "filing_invalid"
  | "receipt_field_invalid"
  | "note_too_long"
  | "tax_reviewed_invalid";

export const TAX_NOTE_MAX = 600;
const MAX_RATES = 8;
/** Порог страны — целое в её валюте; больше миллиарда это опечатка, а не закон. */
const MAX_LIMIT = 1_000_000_000;

function text(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function limit(v: unknown): { ok: true; value: number | null } | { ok: false } {
  const raw = text(v).replace(/[\s'’]/g, "");
  if (!raw) return { ok: true, value: null };
  if (!/^\d{1,10}$/.test(raw)) return { ok: false };
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) return { ok: false };
  return { ok: true, value: n };
}

export type CountryTaxInput = {
  taxRates?: unknown;
  taxRegimeSuggested?: unknown;
  taxCurrency?: unknown;
  smallBusinessLimit?: unknown;
  smallBusinessNote?: unknown;
  ossLimit?: unknown;
  cashRegisterLimit?: unknown;
  bookkeeping?: unknown;
  bookkeepingLimit?: unknown;
  vatFiling?: unknown;
  filingNote?: unknown;
  receiptFields?: unknown;
  taxReviewedOn?: unknown;
  taxReviewedNote?: unknown;
};

/**
 * Разбор налоговой части формы. Ставка читается тем же `parseTaxPercent`, которым её
 * набирает продавец (DR): два разбора одного числа разошлись бы в первый же день.
 */
export function validateCountryTax(
  input: CountryTaxInput,
): { ok: true; data: CountryTaxData } | { ok: false; reason: CountryTaxReason } {
  const rawRates = Array.isArray(input.taxRates) ? input.taxRates.slice(0, MAX_RATES) : [];
  const rates: CountryTaxRate[] = [];
  for (const row of rawRates) {
    const r = row as { percent?: unknown; activities?: unknown };
    const parsed = parseTaxPercent(typeof r.percent === "number" ? String(r.percent) : text(r.percent));
    if (!parsed.ok) return { ok: false, reason: "rate_invalid" };
    // Пустая строка — человек нажал «добавить» и не стал заполнять (приём FB).
    if (parsed.value === null) continue;
    const acts: BusinessActivity[] = [];
    const rawActs = Array.isArray(r.activities) ? r.activities : [];
    for (const a of rawActs) {
      const key = text(a);
      if (!key) continue;
      if (!(BUSINESS_ACTIVITIES as readonly string[]).includes(key)) return { ok: false, reason: "activity_invalid" };
      if (!acts.includes(key as BusinessActivity)) acts.push(key as BusinessActivity);
    }
    // Две строки с одной ставкой — спор двух чисел об одном (правило CV).
    if (rates.some((x) => x.percent === parsed.value)) return { ok: false, reason: "rate_duplicate" };
    rates.push({ percent: parsed.value, activities: acts });
  }
  // Стандартная первой — так читает документ с НДС (приём `taxSummary` в DR).
  rates.sort((a, b) => b.percent - a.percent);

  const regimeRaw = text(input.taxRegimeSuggested);
  let regime: TaxRegime | null = null;
  if (regimeRaw) {
    // `UNSPECIFIED` предложением не бывает: «мы не знаем» это отсутствие предложения.
    if (regimeRaw !== "VAT" && regimeRaw !== "NOT_VAT") return { ok: false, reason: "regime_invalid" };
    regime = regimeRaw;
  }

  const currencyRaw = text(input.taxCurrency).toUpperCase();
  if (currencyRaw && !/^[A-Z]{3}$/.test(currencyRaw)) return { ok: false, reason: "currency_invalid" };

  const small = limit(input.smallBusinessLimit);
  if (!small.ok) return { ok: false, reason: "limit_invalid" };
  const oss = limit(input.ossLimit);
  if (!oss.ok) return { ok: false, reason: "limit_invalid" };
  const cash = limit(input.cashRegisterLimit);
  if (!cash.ok) return { ok: false, reason: "limit_invalid" };
  const books = limit(input.bookkeepingLimit);
  if (!books.ok) return { ok: false, reason: "limit_invalid" };

  const bookkeepingRaw = text(input.bookkeeping);
  if (bookkeepingRaw && !(BOOKKEEPING_KINDS as readonly string[]).includes(bookkeepingRaw)) {
    return { ok: false, reason: "bookkeeping_invalid" };
  }
  const filingRaw = text(input.vatFiling);
  if (filingRaw && !(VAT_FILINGS as readonly string[]).includes(filingRaw)) {
    return { ok: false, reason: "filing_invalid" };
  }

  const fields: ReceiptField[] = [];
  const rawFields = Array.isArray(input.receiptFields) ? input.receiptFields : [];
  for (const f of rawFields) {
    const key = text(f);
    if (!key) continue;
    if (!(RECEIPT_FIELDS as readonly string[]).includes(key)) return { ok: false, reason: "receipt_field_invalid" };
    if (!fields.includes(key as ReceiptField)) fields.push(key as ReceiptField);
  }

  const smallNote = text(input.smallBusinessNote);
  const filingNote = text(input.filingNote);
  const taxNote = text(input.taxReviewedNote);
  if (smallNote.length > TAX_NOTE_MAX || filingNote.length > TAX_NOTE_MAX || taxNote.length > TAX_NOTE_MAX) {
    return { ok: false, reason: "note_too_long" };
  }

  let taxReviewedOn: Date | null = null;
  const reviewedRaw = text(input.taxReviewedOn);
  if (reviewedRaw) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(reviewedRaw)) return { ok: false, reason: "tax_reviewed_invalid" };
    const d = new Date(`${reviewedRaw}T00:00:00.000Z`);
    if (Number.isNaN(d.getTime())) return { ok: false, reason: "tax_reviewed_invalid" };
    taxReviewedOn = d;
  }

  return {
    ok: true,
    data: {
      taxRates: rates,
      taxRegimeSuggested: regime,
      taxCurrency: currencyRaw || null,
      smallBusinessLimit: small.value,
      smallBusinessNote: smallNote || null,
      ossLimit: oss.value,
      cashRegisterLimit: cash.value,
      bookkeeping: (bookkeepingRaw || null) as BookkeepingKind | null,
      bookkeepingLimit: books.value,
      vatFiling: (filingRaw || null) as VatFiling | null,
      filingNote: filingNote || null,
      receiptFields: fields,
      taxReviewedOn,
      taxReviewedNote: taxNote || null,
    },
  };
}

/** Строка профиля так, как её читает код подсказок: только налоговая часть. */
export type CountryTaxProfile = Pick<
  CountryTaxData,
  | "taxRates"
  | "taxRegimeSuggested"
  | "taxCurrency"
  | "smallBusinessLimit"
  | "smallBusinessNote"
  | "ossLimit"
  | "cashRegisterLimit"
  | "bookkeeping"
  | "bookkeepingLimit"
  | "vatFiling"
  | "filingNote"
  | "receiptFields"
  | "taxReviewedOn"
> & { active?: boolean };

export type RateHint = {
  rates: number[];
  /** Откуда число: проверенный профиль страны или запасной реестр в коде (DR). */
  source: "profile" | "registry";
  /** Дата проверки — её показываем рядом, чтобы устаревшая подсказка была видна глазом. */
  checkedOn: string | null;
};

/**
 * Подсказки ставок — **один автор на проект**: профиль страны старше реестра в коде, а
 * реестр остаётся запасным для стран без профиля (fail-open, приём GS: у страны без
 * профиля подсказка лучше пустого поля). Выключенный профиль подсказкой не считается —
 * дословно правило EP: выключенный профиль молчит, а не говорит «всё в порядке».
 */
export function taxRateHints(profile: CountryTaxProfile | null, country: string | null | undefined): RateHint | null {
  if (profile && profile.active !== false && profile.taxRates.length > 0) {
    return {
      rates: profile.taxRates.map((r) => r.percent),
      source: "profile",
      checkedOn: profile.taxReviewedOn ? profile.taxReviewedOn.toISOString().slice(0, 10) : null,
    };
  }
  const hint = countryTaxHint(country);
  if (!hint) return null;
  return { rates: hint.rates, source: "registry", checkedOn: hint.checkedOn };
}

/** Ставка, предложенная виду деятельности. Общая строка (без видов) — запасная. */
export function rateForActivity(profile: CountryTaxProfile | null, activity: BusinessActivity): number | null {
  if (!profile || profile.active === false) return null;
  const named = profile.taxRates.find((r) => r.activities.includes(activity));
  if (named) return named.percent;
  const general = profile.taxRates.find((r) => r.activities.length === 0);
  return general ? general.percent : null;
}

/**
 * Виды деятельности, к которым относится тип позиции (слайс IT). Товар бывает и у лавки,
 * и у пекарни, и у производства — поэтому кандидатов несколько, и выбирает их
 * пересечение с тем, что владелец назвал сам (GS).
 */
const KIND_ACTIVITIES: Record<string, readonly BusinessActivity[]> = {
  GOODS: ["goods", "food", "manufacturing"],
  DIGITAL: ["goods"],
  SERVICE: ["services", "lodging"],
  BOOKING: ["lodging", "services"],
  CLASS: ["classes"],
  PASS: ["classes"],
};

/**
 * Ставка, которую профиль страны предлагает **этой позиции** (ТЗ: «НДС подставляется из
 * налогового профиля»). Подставляется только однозначное: у лавки, торгующей и едой, и
 * вещами, ставки разные — и тогда числа нет вовсе, остаются плитки подсказки (выбор за
 * продавцом, решение DR). Реестр в коде (DR) не подставляет: он подсказка, а не
 * проверенный профиль. Режим не плательщика — ставки нет.
 */
export function rateForKind(
  profile: CountryTaxProfile | null,
  activities: readonly string[],
  kind: string,
  regime: TaxRegime,
): number | null {
  if (regime !== "VAT") return null;
  if (!profile || profile.active === false || profile.taxRates.length === 0) return null;
  const candidates = KIND_ACTIVITIES[kind] ?? [];
  const named = activities.filter((a) => (candidates as readonly string[]).includes(a)) as BusinessActivity[];
  const pool = named.length > 0 ? named : activities.length === 0 ? [...candidates] : [];
  const rates = new Set<number>();
  for (const a of pool) {
    const r = rateForActivity(profile, a);
    if (r !== null) rates.add(r);
  }
  if (rates.size === 1) return [...rates][0];
  if (rates.size === 0) {
    const general = profile.taxRates.find((r) => r.activities.length === 0);
    return general ? general.percent : null;
  }
  return null;
}

export type ActivitySuggestion = { activity: BusinessActivity; percent: number | null };

export type CompanyTaxSuggestion = {
  /** Есть ли у профиля налоговая часть вообще. Нет — экран молчит, а не хвалит. */
  hasProfile: boolean;
  regime: TaxRegime | null;
  /** Ставки по видам деятельности самой компании; `null` — профиль её вида не называет. */
  activities: ActivitySuggestion[];
  /** Виды деятельности компании, для которых ставка не предложена (нестыковка из ТЗ). */
  unknownActivities: BusinessActivity[];
  generalRate: number | null;
};

/**
 * Что профиль страны предлагает этой компании. Виды деятельности берём те, что выбрал
 * владелец (GS); список пуст — предлагаем общую ставку: пустой список там означает «всё»,
 * и второй смысл у него заводить нельзя.
 */
export function suggestForCompany(
  profile: CountryTaxProfile | null,
  activities: readonly string[],
): CompanyTaxSuggestion {
  const has = Boolean(profile && profile.active !== false && profile.taxRates.length > 0);
  const generalRate = profile?.taxRates.find((r) => r.activities.length === 0)?.percent ?? null;
  const known = (activities.filter((a) => (BUSINESS_ACTIVITIES as readonly string[]).includes(a)) as BusinessActivity[])
    // Порядок реестра, а не порядок выбора: список обязан читаться одинаково.
    .slice()
    .sort((a, b) => BUSINESS_ACTIVITIES.indexOf(a) - BUSINESS_ACTIVITIES.indexOf(b));
  const rows: ActivitySuggestion[] = known.map((activity) => ({
    activity,
    percent: rateForActivity(profile, activity),
  }));
  return {
    hasProfile: has,
    regime: profile && profile.active !== false ? (profile.taxRegimeSuggested ?? null) : null,
    activities: rows,
    unknownActivities: has ? rows.filter((r) => r.percent === null).map((r) => r.activity) : [],
    generalRate: profile && profile.active !== false ? generalRate : null,
  };
}

/**
 * Требует ли проверки заявленный режим. Расхождение не запрещает ничего (решение 3): оно
 * помечается словами, и решает бухгалтер продавца, а не платформа.
 */
export function regimeNeedsReview(declared: TaxRegime, suggested: TaxRegime | null): boolean {
  if (!suggested) return false;
  if (declared === "UNSPECIFIED") return true;
  return declared !== suggested;
}

/** Та же пометка у ставки предложения: число продавца разошлось с профилем страны. */
export function rateNeedsReview(declared: number | null | undefined, allowed: readonly number[]): boolean {
  if (declared === null || declared === undefined) return false;
  if (allowed.length === 0) return false;
  return !allowed.includes(declared);
}

/** Страны, у которых есть хотя бы запасная подсказка, — для списка в экране владельца. */
export const COUNTRIES_WITH_TAX_HINT = Object.keys(COUNTRY_TAX_HINTS);

/**
 * Ставки из JSONB. Разбор один на проект: страница владельца, карточка предприятия и форма
 * предложения читают их одним кодом — вторая копия разошлась бы с первой (урок BX).
 * Негодная запись читается как «ставок нет», а не как часть правды (правило BK): выдать
 * половину таблицы за таблицу страны хуже, чем сказать, что профиля нет.
 */
export function readTaxRates(raw: unknown): CountryTaxRate[] {
  if (!Array.isArray(raw)) return [];
  const rates: CountryTaxRate[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") return [];
    const r = row as { percent?: unknown; activities?: unknown };
    const percent = typeof r.percent === "number" ? r.percent : Number(r.percent);
    if (!Number.isFinite(percent) || percent < 0 || percent >= 100) return [];
    const acts: BusinessActivity[] = [];
    if (r.activities !== undefined && !Array.isArray(r.activities)) return [];
    for (const a of (r.activities as unknown[]) ?? []) {
      if (typeof a !== "string" || !(BUSINESS_ACTIVITIES as readonly string[]).includes(a)) return [];
      if (!acts.includes(a as BusinessActivity)) acts.push(a as BusinessActivity);
    }
    rates.push({ percent, activities: acts });
  }
  return rates.sort((a, b) => b.percent - a.percent);
}

/** Строка `CountryProfile` из базы → налоговая часть так, как её читают правила выше. */
export function taxProfileFromRow(
  row: {
    active?: boolean;
    taxRates?: unknown;
    taxRegimeSuggested?: string | null;
    taxCurrency?: string | null;
    smallBusinessLimit?: number | null;
    smallBusinessNote?: string | null;
    ossLimit?: number | null;
    cashRegisterLimit?: number | null;
    bookkeeping?: string | null;
    bookkeepingLimit?: number | null;
    vatFiling?: string | null;
    filingNote?: string | null;
    receiptFields?: string[] | null;
    taxReviewedOn?: Date | null;
  } | null,
): CountryTaxProfile | null {
  if (!row) return null;
  const regime = row.taxRegimeSuggested;
  const books = row.bookkeeping;
  const filing = row.vatFiling;
  return {
    active: row.active ?? true,
    taxRates: readTaxRates(row.taxRates),
    taxRegimeSuggested: regime === "VAT" || regime === "NOT_VAT" ? regime : null,
    taxCurrency: row.taxCurrency ?? null,
    smallBusinessLimit: row.smallBusinessLimit ?? null,
    smallBusinessNote: row.smallBusinessNote ?? null,
    ossLimit: row.ossLimit ?? null,
    cashRegisterLimit: row.cashRegisterLimit ?? null,
    bookkeeping: books && (BOOKKEEPING_KINDS as readonly string[]).includes(books) ? (books as BookkeepingKind) : null,
    bookkeepingLimit: row.bookkeepingLimit ?? null,
    vatFiling: filing && (VAT_FILINGS as readonly string[]).includes(filing) ? (filing as VatFiling) : null,
    filingNote: row.filingNote ?? null,
    receiptFields: ((row.receiptFields ?? []) as string[]).filter((f): f is ReceiptField =>
      (RECEIPT_FIELDS as readonly string[]).includes(f),
    ),
    taxReviewedOn: row.taxReviewedOn ?? null,
  };
}
