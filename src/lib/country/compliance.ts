/**
 * Соответствие по странам (ТЗ WPP 17, слайс EP) — чистая функция, без Prisma.
 *
 * **Это указатель, а не калитка.** Ничего не гасит и ничего не держит: продажу в страну
 * гасит только экспортный блок EG (запрет производителя или эмбарго платформы), а здесь
 * платформа говорит продавцу, чего не хватает именно для этой страны — дословно ТЗ:
 * «мастер и ИИ-ассистент показывают, каких полей и документов не хватает именно для неё».
 *
 * Профиля нет, он выключен или не проверен юристом — **молчим или говорим это словами**,
 * но не выдаём отсутствие правил за «всё в порядке»: ТЗ требует проверки правил юристом
 * перед открытием продаж, и наш черновик нормой не является.
 */
import { certMarkLabel } from "@/lib/country/marks";

export type ComplianceProfile = {
  country: string;
  active: boolean;
  requiredMarks: string[];
  requiredLanguages: string[];
  requiresHsCode: boolean;
  requiresOrigin: boolean;
  minReturnDays: number | null;
  minWarrantyMonths: number | null;
  cryptoRestricted: boolean;
  note: string | null;
  reviewedOn: Date | null;
};

/** Документ паспорта в той части, что относится к сертификации (слайс EP). */
export type ComplianceCertificate = {
  mark: string | null;
  markCustom: string | null;
  /** Пусто — знак относится ко всем странам: сертификат CE не перечисляет 27 стран. */
  countries: string[];
  expiresOn: string | null;
};

export type ComplianceSubject = {
  language: string;
  hsCode: string | null;
  originCountry: string | null;
  certificates: ComplianceCertificate[];
  /** Ставка налога, действующая для страны (с учётом страновых условий EI). */
  taxPercent: number | null;
  /** Режим предприятия: не плательщик — ставка не нужна, и это не пробел. */
  taxRegime: "UNSPECIFIED" | "VAT" | "NOT_VAT";
  returnDays: number | null;
  warrantyMonths: number | null;
};

export type ComplianceCode =
  | "no_profile"
  | "profile_inactive"
  | "profile_unreviewed"
  | "hs_code_missing"
  | "origin_missing"
  | "mark_missing"
  | "mark_expired"
  | "language_missing"
  | "tax_rate_missing"
  | "return_below_min"
  | "warranty_below_min"
  | "crypto_restricted";

export type ComplianceItem = {
  code: ComplianceCode;
  /** Поле или блок, к которому относится замечание — чтобы вести человека по экрану. */
  field?: "hsCode" | "originCountry" | "documents" | "language" | "tax" | "returns" | "warranty";
  /** Подстановки для подписи: знак, язык, число. */
  mark?: string;
  language?: string;
  days?: number;
  months?: number;
};

export type ComplianceResult = {
  country: string;
  /** Чего не хватает для продажи в стране — по убыванию важности. */
  items: ComplianceItem[];
  /** Заметка платформы словами; показывается как есть. */
  note: string | null;
  /** Правила этой страны проверены юристом — иначе на экране стоит оговорка. */
  reviewed: boolean;
};

function expired(iso: string | null, now: Date): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  return d.getTime() < now.getTime();
}

function coversCountry(cert: ComplianceCertificate, country: string): boolean {
  if (cert.countries.length === 0) return true;
  return cert.countries.includes(country);
}

/**
 * Что не готово для продажи в стране. Порядок: сперва то, без чего продажа незаконна
 * (знаки, код, язык), потом права покупателя, потом предупреждения.
 */
export function checkCountryCompliance(input: {
  profile: ComplianceProfile | null;
  subject: ComplianceSubject;
  now: Date;
  country: string;
}): ComplianceResult {
  const { profile, subject, now } = input;
  const country = input.country.toUpperCase();

  if (!profile) return { country, items: [{ code: "no_profile" }], note: null, reviewed: false };
  if (!profile.active) {
    return { country, items: [{ code: "profile_inactive" }], note: profile.note, reviewed: Boolean(profile.reviewedOn) };
  }

  const items: ComplianceItem[] = [];

  for (const mark of profile.requiredMarks) {
    const matching = subject.certificates.filter((c) => c.mark === mark && coversCountry(c, country));
    if (matching.length === 0) {
      items.push({ code: "mark_missing", field: "documents", mark: certMarkLabel(mark, null) });
      continue;
    }
    // Истёкший знак — не «нет знака»: документ есть, и продавцу надо продлить именно его.
    if (matching.every((c) => expired(c.expiresOn, now))) {
      items.push({ code: "mark_expired", field: "documents", mark: certMarkLabel(mark, null) });
    }
  }

  if (profile.requiresHsCode && !subject.hsCode) items.push({ code: "hs_code_missing", field: "hsCode" });
  if (profile.requiresOrigin && !subject.originCountry) items.push({ code: "origin_missing", field: "originCountry" });

  if (profile.requiredLanguages.length > 0 && !profile.requiredLanguages.includes(subject.language)) {
    // Перевода содержимого в проекте нет (решение BB), поэтому это замечание, а не отказ:
    // паспорт на чужом языке продаётся, но продавец обязан знать, что страна требует своего.
    for (const lang of profile.requiredLanguages) items.push({ code: "language_missing", field: "language", language: lang });
  }

  // Плательщик без ставки для страны напечатает чек без налога — а в ЕС такой документ
  // документом не является (разбор DR). Не плательщику ставка не нужна, и это не пробел.
  if (subject.taxRegime === "VAT" && subject.taxPercent === null) items.push({ code: "tax_rate_missing", field: "tax" });

  if (profile.minReturnDays !== null && (subject.returnDays === null || subject.returnDays < profile.minReturnDays)) {
    items.push({ code: "return_below_min", field: "returns", days: profile.minReturnDays });
  }
  if (
    profile.minWarrantyMonths !== null &&
    (subject.warrantyMonths === null || subject.warrantyMonths < profile.minWarrantyMonths)
  ) {
    items.push({ code: "warranty_below_min", field: "warranty", months: profile.minWarrantyMonths });
  }

  if (profile.cryptoRestricted) items.push({ code: "crypto_restricted" });
  if (!profile.reviewedOn) items.push({ code: "profile_unreviewed" });

  return { country, items, note: profile.note, reviewed: Boolean(profile.reviewedOn) };
}

/**
 * Пробелы, из-за которых стоит завести задачу предприятию. Предупреждения
 * (ограниченные криптоплатежи, непроверенный профиль, отсутствие профиля) задачей не
 * становятся: по ним продавцу делать нечего, а задача, которую нельзя закрыть работой,
 * приучает закрывать их не читая (правило AA).
 */
const ACTIONABLE: ComplianceCode[] = [
  "mark_missing",
  "mark_expired",
  "hs_code_missing",
  "origin_missing",
  "language_missing",
  "tax_rate_missing",
  "return_below_min",
  "warranty_below_min",
];

export function actionableItems(result: ComplianceResult): ComplianceItem[] {
  return result.items.filter((i) => ACTIONABLE.includes(i.code));
}

export function hasGaps(result: ComplianceResult): boolean {
  return actionableItems(result).length > 0;
}
