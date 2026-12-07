/**
 * Запрещённые и ограниченные группы товаров (ТЗ WPP 12.4), слайс EH.
 *
 * Реестр в коде — как лист проверок AP, лестница BD, виды заведения BN и библиотека полей
 * рубрик DX: у группы есть слова на двенадцати языках, а строка из базы выходит на экран
 * пустой (болезнь уборки AU).
 *
 * Признак — **заявление автора**, которое спрашивается вслух, а не угадывается нами:
 * своего распознавателя запрещённого по словам описания не заводим, ложный запрет хуже
 * пропущенного паспорта (тот же разбор, которым DQ отказался от собственного списка слов).
 * Подсказывает ИИ-проверка (DQ), снимает паспорт модератор (DQ § 2.2).
 */

export const RESTRICTION_LEVELS = ["banned", "restricted"] as const;
export type RestrictionLevel = (typeof RESTRICTION_LEVELS)[number];

export type RestrictionSpec = {
  key: string;
  level: RestrictionLevel;
  /** Нужна ли продавцу опубликованная бумага рубрики «лицензия» (BV). */
  license: boolean;
  /** Возрастной порог покупателя или `null`. */
  minAge: number | null;
};

/**
 * Запрещённые группы — ровно те четыре, что называет ТЗ. Ограниченные — алкоголь, табак и
 * лекарства, тоже дословно. Пятой группы «на всякий случай» не заводим: признак, за
 * которым нет правила, это обещание, а не ограничение (правило BE).
 *
 * Возраст 18 — общий минимум, а не истина по странам: своей таблицы порогов по странам не
 * держим (разборы BN о синтаксисе OSM и DR о ставках налога), а поднять порог производитель
 * вправе полем экспортного блока (`exportMinAge`, EG).
 */
export const RESTRICTIONS: readonly RestrictionSpec[] = [
  { key: "weapons", level: "banned", license: false, minAge: null },
  { key: "drugs", level: "banned", license: false, minAge: null },
  { key: "counterfeit", level: "banned", license: false, minAge: null },
  { key: "hazardous", level: "banned", license: false, minAge: null },
  { key: "alcohol", level: "restricted", license: true, minAge: 18 },
  { key: "tobacco", level: "restricted", license: true, minAge: 18 },
  { key: "medicine", level: "restricted", license: true, minAge: null },
] as const;

const BY_KEY = new Map(RESTRICTIONS.map((r) => [r.key, r]));

export const RESTRICTION_KEYS = RESTRICTIONS.map((r) => r.key);

export function isRestrictionKey(raw: unknown): raw is string {
  return typeof raw === "string" && BY_KEY.has(raw);
}

export function restrictionSpec(key: string): RestrictionSpec | null {
  return BY_KEY.get(key) ?? null;
}

export function restrictionsOfLevel(level: RestrictionLevel): RestrictionSpec[] {
  return RESTRICTIONS.filter((r) => r.level === level);
}

/** Набор из того, что прислала форма: порядок реестра, без повторов, негодное отброшено. */
export function cleanRestrictions(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
  const seen = new Set<string>();
  for (const v of list) if (isRestrictionKey(v)) seen.add(v);
  return RESTRICTION_KEYS.filter((k) => seen.has(k));
}

/** Запрещённые группы, отмеченные у паспорта: именно они держат публикацию. */
export function bannedAmong(keys: readonly string[]): string[] {
  return keys.filter((k) => restrictionSpec(k)?.level === "banned");
}

export function hasBanned(keys: readonly string[]): boolean {
  return bannedAmong(keys).length > 0;
}

/** Группы, требующие лицензии продавца. */
export function licensedAmong(keys: readonly string[]): string[] {
  return keys.filter((k) => restrictionSpec(k)?.license === true);
}

export function needsSellerLicense(keys: readonly string[]): boolean {
  return licensedAmong(keys).length > 0;
}

/**
 * Возрастной порог карточки: наибольший из порогов групп и заявления производителя
 * (`exportMinAge`, EG) — заявление сильнее общего минимума. Нет порога — `null`, а не
 * ноль: ноль читался бы как «возраст проверен и он любой» (правило BD о `levelFor(null)`).
 */
export function ageThreshold(keys: readonly string[], declaredMinAge: number | null): number | null {
  let max = declaredMinAge !== null && declaredMinAge > 0 ? declaredMinAge : null;
  for (const key of keys) {
    const spec = restrictionSpec(key);
    if (!spec?.minAge) continue;
    if (max === null || spec.minAge > max) max = spec.minAge;
  }
  return max;
}

/**
 * Пустил ли нас подтверждённый возраст. Подтверждение 18+ не снимает заслонку 21+ — иначе
 * порог производителя ничего не значил бы.
 */
export function ageConfirmed(threshold: number | null, confirmed: number | null): boolean {
  if (threshold === null) return true;
  return confirmed !== null && confirmed >= threshold;
}

/** Разбор cookie подтверждения: только целое в разумных пределах, иначе «не подтверждён». */
export function parseConfirmedAge(raw: string | null | undefined): number | null {
  if (!raw) return null;
  if (!/^\d{1,3}$/.test(raw)) return null;
  const n = Number(raw);
  return n >= 1 && n <= 120 ? n : null;
}

export const AGE_COOKIE = "trn_age";

export type LicenseHoldReason = "no_license";

/**
 * Нужна ли свёртка `ProductOffer.licenseHoldAt`. Чистое правило: ограниченная группа у
 * паспорта плюс отсутствие опубликованной бумаги рубрики «лицензия» у продавца (BV).
 *
 * Своей проверки лицензии по государственному реестру нет, и это сказано на экране:
 * бумага — заявление продавца со ссылкой на реестр лицензиара, а судит его модератор
 * пунктом листа и жалоба (разборы BV и DR).
 */
export function licenseHoldFor(input: {
  restrictions: readonly string[];
  hasLicenseDoc: boolean;
}): { hold: boolean; reason: LicenseHoldReason | null } {
  if (!needsSellerLicense(input.restrictions)) return { hold: false, reason: null };
  if (input.hasLicenseDoc) return { hold: false, reason: null };
  return { hold: true, reason: "no_license" };
}
