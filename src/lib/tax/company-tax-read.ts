/**
 * Что налоговый профиль страны предлагает этой компании (слайс HA). Читает базу и зовёт
 * чистые правила `country-tax.ts`; второго места, которое считает то же, нет (правило BI).
 */
import { prisma } from "@/lib/prisma";
import {
  rateForKind,
  suggestForCompany,
  taxProfileFromRow,
  taxRateHints,
  type ActivitySuggestion,
  type BookkeepingKind,
  type ReceiptField,
  type VatFiling,
} from "@/lib/tax/country-tax";
import type { TaxRegime } from "@/lib/tax/vat";
import { PRODUCT_KINDS } from "@/lib/products/kinds";

/** Вид для клиентского компонента: даты строками, лишних полей нет. */
export type CountryTaxView = {
  country: string;
  hasProfile: boolean;
  regime: TaxRegime | null;
  activities: ActivitySuggestion[];
  unknownActivities: string[];
  generalRate: number | null;
  currency: string | null;
  smallBusinessLimit: number | null;
  smallBusinessNote: string | null;
  ossLimit: number | null;
  cashRegisterLimit: number | null;
  bookkeeping: BookkeepingKind | null;
  bookkeepingLimit: number | null;
  vatFiling: VatFiling | null;
  filingNote: string | null;
  receiptFields: ReceiptField[];
  reviewedOn: string | null;
  /** Подсказка ставок: профиль старше реестра в коде, реестр — запасной (fail-open). */
  rateHint: { rates: number[]; source: "profile" | "registry"; checkedOn: string | null } | null;
};

const SELECT = {
  active: true,
  taxRates: true,
  taxRegimeSuggested: true,
  taxCurrency: true,
  smallBusinessLimit: true,
  smallBusinessNote: true,
  ossLimit: true,
  cashRegisterLimit: true,
  bookkeeping: true,
  bookkeepingLimit: true,
  vatFiling: true,
  filingNote: true,
  receiptFields: true,
  taxReviewedOn: true,
} as const;

export async function readCountryTaxView(
  countryCode: string | null | undefined,
  activities: readonly string[],
): Promise<CountryTaxView | null> {
  const code = (countryCode ?? "").trim().toUpperCase();
  // Страны нет — предлагать нечего: страна у компании и есть ключ профиля.
  if (!/^[A-Z]{2}$/.test(code)) return null;

  const row = await prisma.countryProfile.findUnique({ where: { country: code }, select: SELECT });
  const profile = taxProfileFromRow(row);
  const suggestion = suggestForCompany(profile, activities);

  return {
    country: code,
    hasProfile: suggestion.hasProfile,
    regime: suggestion.regime,
    activities: suggestion.activities,
    unknownActivities: suggestion.unknownActivities,
    generalRate: suggestion.generalRate,
    currency: profile?.taxCurrency ?? null,
    smallBusinessLimit: profile?.smallBusinessLimit ?? null,
    smallBusinessNote: profile?.smallBusinessNote ?? null,
    ossLimit: profile?.ossLimit ?? null,
    cashRegisterLimit: profile?.cashRegisterLimit ?? null,
    bookkeeping: profile?.bookkeeping ?? null,
    bookkeepingLimit: profile?.bookkeepingLimit ?? null,
    vatFiling: profile?.vatFiling ?? null,
    filingNote: profile?.filingNote ?? null,
    receiptFields: profile?.receiptFields ?? [],
    reviewedOn: profile?.taxReviewedOn ? profile.taxReviewedOn.toISOString().slice(0, 10) : null,
    rateHint: taxRateHints(profile, code),
  };
}

/** Подсказка ставок одной страны — для формы предложения (профиль старше реестра). */
export async function readRateHint(countryCode: string | null | undefined): Promise<CountryTaxView["rateHint"]> {
  const code = (countryCode ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return null;
  const row = await prisma.countryProfile.findUnique({ where: { country: code }, select: SELECT });
  return taxRateHints(taxProfileFromRow(row), code);
}

/**
 * Ставка, которую подставить **новому** предложению этой позиции (слайс IT): из
 * проверенного профиля страны и только однозначная. Читают обе двери заведения цены —
 * мастер и страница паспорта, — правило одно (`rateForKind`).
 */
export async function readKindTaxRates(company: {
  countryCode: string | null;
  taxRegime: TaxRegime;
  activities: readonly string[];
}): Promise<Record<string, number | null>> {
  const out: Record<string, number | null> = {};
  const code = (company.countryCode ?? "").trim().toUpperCase();
  if (company.taxRegime !== "VAT" || !/^[A-Z]{2}$/.test(code)) return out;
  const row = await prisma.countryProfile.findUnique({ where: { country: code }, select: SELECT });
  const profile = taxProfileFromRow(row);
  // Тип позиции у мастера меняется на ходу, поэтому считаем все шесть одним чтением.
  for (const kind of PRODUCT_KINDS) out[kind] = rateForKind(profile, company.activities, kind, company.taxRegime);
  return out;
}

/**
 * Подсказки по списку стран — для условий по странам (EI): у предложения стран много, и
 * запрос на страну в цикле был бы дефектом производительности AD.
 */
export async function readRateHints(
  countries: readonly string[],
): Promise<Record<string, NonNullable<CountryTaxView["rateHint"]>>> {
  const codes = [...new Set(countries.map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)))];
  if (codes.length === 0) return {};
  const rows = await prisma.countryProfile.findMany({
    where: { country: { in: codes } },
    select: { country: true, ...SELECT },
  });
  const byCountry = new Map(rows.map((r) => [r.country, r]));
  const out: Record<string, NonNullable<CountryTaxView["rateHint"]>> = {};
  for (const code of codes) {
    const hint = taxRateHints(taxProfileFromRow(byCountry.get(code) ?? null), code);
    if (hint) out[code] = hint;
  }
  return out;
}
