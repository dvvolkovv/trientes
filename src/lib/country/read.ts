/**
 * Чтение страновых профилей и сборка соответствия по живым данным (слайс EP).
 * Правила — чистые (`compliance.ts`), здесь только запросы: вторая реализация правила
 * разошлась бы с первой (урок BX о двух сборках одной витрины).
 */
import { prisma } from "@/lib/prisma";
import {
  checkCountryCompliance,
  type ComplianceCertificate,
  type ComplianceProfile,
  type ComplianceResult,
} from "@/lib/country/compliance";
import { offerTermsFor, type CountryTermsRow } from "@/lib/products/country-terms";
import { effectiveSellCountries } from "@/lib/export-control/rules";
import type { TaxRegime } from "@/lib/tax/vat";
import { isUnitSystem, type UnitSystem } from "@/lib/units/convert";

const PROFILE_SELECT = {
  country: true,
  active: true,
  requiredMarks: true,
  requiredLanguages: true,
  requiresHsCode: true,
  requiresOrigin: true,
  minReturnDays: true,
  minWarrantyMonths: true,
  cryptoRestricted: true,
  note: true,
  reviewedOn: true,
} as const;

export async function readCountryProfiles(countries: readonly string[]): Promise<Map<string, ComplianceProfile>> {
  const codes = [...new Set(countries.map((c) => c.trim().toUpperCase()).filter(Boolean))];
  if (codes.length === 0) return new Map();
  const rows = await prisma.countryProfile.findMany({ where: { country: { in: codes } }, select: PROFILE_SELECT });
  return new Map(rows.map((r) => [r.country, r as ComplianceProfile]));
}

/** Сертификаты паспорта — из его же документов (решение EP: своей таблицы нет). */
export function certificatesOf(documents: unknown): ComplianceCertificate[] {
  const list = Array.isArray(documents) ? documents : [];
  const out: ComplianceCertificate[] = [];
  for (const row of list) {
    const r = (row ?? {}) as Record<string, unknown>;
    const mark = typeof r.mark === "string" ? r.mark : null;
    if (!mark) continue;
    out.push({
      mark,
      markCustom: typeof r.markCustom === "string" ? r.markCustom : null,
      countries: Array.isArray(r.countries) ? r.countries.filter((c): c is string => typeof c === "string") : [],
      expiresOn: typeof r.expiresOn === "string" ? r.expiresOn : null,
    });
  }
  return out;
}

export type ComplianceInputs = {
  product: {
    language: string;
    hsCode: string | null;
    originCountry: string | null;
    documents: unknown;
    warrantyMonths: number | null;
  };
  offer: {
    taxPercent: number | null;
    returnDays: number | null;
    returnPolicy: string | null;
    warrantyMonths: number | null;
    warrantyTerms: string | null;
    price: number;
    currency: string;
    sellCountries: string[];
    countryTerms: readonly CountryTermsRow[];
  };
  company: {
    countryCode: string | null;
    country: string | null;
    taxRegime: TaxRegime;
    returnDays: number | null;
    returnPolicy: string | null;
  };
};

/**
 * Соответствие по каждой стране, в которой продавец заявил продажу. Берём **действующие**
 * условия страны (EI), а не базовые: продавец мог назвать для неё свой возврат и свою
 * ставку, и считать по базовым значило бы ругать его за то, что он уже сделал.
 */
export async function complianceForOffer(input: ComplianceInputs, now = new Date()): Promise<ComplianceResult[]> {
  // Страны продажи — те же, что читает экспортный блок EG: пустой список означает страну
  // предприятия, а не «везде» (его правило, не наше).
  const countries = effectiveSellCountries(
    { sellCountries: input.offer.sellCountries },
    { countryCode: input.company.countryCode, country: input.company.country },
  );
  if (countries.length === 0) return [];
  const profiles = await readCountryProfiles(countries);
  const certificates = certificatesOf(input.product.documents);

  return countries.map((country) => {
    const terms = offerTermsFor({
      base: {
        price: input.offer.price,
        currency: input.offer.currency,
        taxPercent: input.offer.taxPercent,
        cashbackPercent: null,
        returnDays: input.offer.returnDays,
        returnPolicy: input.offer.returnPolicy,
        warrantyMonths: input.offer.warrantyMonths,
        warrantyTerms: input.offer.warrantyTerms,
      },
      terms: input.offer.countryTerms,
      country,
      companyReturn: { days: input.company.returnDays, policy: input.company.returnPolicy },
    });
    return checkCountryCompliance({
      profile: profiles.get(country) ?? null,
      country,
      now,
      subject: {
        language: input.product.language,
        hsCode: input.product.hsCode,
        originCountry: input.product.originCountry,
        certificates,
        taxPercent: terms.taxPercent,
        taxRegime: input.company.taxRegime,
        returnDays: terms.returnDays,
        // Гарантия покупателю — лучшая из двух обещанных: производителя и продавца.
        // Законный минимум страны выполняется любой из них (разбор EJ: на карточке
        // стоят обе, и ни одна не отменяет другую).
        warrantyMonths: Math.max(terms.warrantyMonths ?? 0, input.product.warrantyMonths ?? 0) || null,
      },
    });
  });
}

/**
 * Система единиц страны покупателя (ТЗ WPP 17, слайс FB). Выключенный или незаведённый
 * профиль **молчит** — правило EP сохранено дословно: мы не знаем, как эта страна читает
 * величины, и подставлять систему по своему списку стран значило бы завести вторую
 * таблицу стран рядом с профилями (болезнь своей копии локалей, уборка AU).
 */
export async function readUnitSystem(country: string | null | undefined): Promise<UnitSystem> {
  const code = (country ?? "").trim().toUpperCase();
  if (!code) return "METRIC";
  const row = await prisma.countryProfile.findUnique({
    where: { country: code },
    select: { active: true, unitSystem: true },
  });
  if (!row || !row.active) return "METRIC";
  return isUnitSystem(row.unitSystem) ? row.unitSystem : "METRIC";
}
