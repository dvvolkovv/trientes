/**
 * Страновой профиль — чистый разбор и правила, без Prisma (ТЗ WPP 17, слайс EP).
 *
 * Главное решение слайса: **профиль подсказывает, а не запрещает**. Страну гасит только
 * экспортный блок EG (запрет производителя или эмбарго платформы); здесь мы говорим
 * продавцу, чего не хватает для продажи в стране. Иначе первый же заведённый профиль
 * снял бы с витрины живые предложения — наказание за правило, которого не было
 * (прецеденты DV и EF).
 */
import { COUNTRIES } from "@/lib/countries";
import { SUPPORTED_LOCALES } from "@/lib/locales";
import { REQUIRABLE_MARKS } from "@/lib/country/marks";
import { UNIT_SYSTEMS, type UnitSystem } from "@/lib/units/convert";

// Систем единиц три (`METRIC` / `US` / `UK`), и список живёт у самого пересчёта: автор
// значения один (слайс FB). Прежнее `IMPERIAL` переименовано, а не оставлено синонимом —
// живых профилей в базе было ноль, проверено запросом; масса и длина у США и
// Великобритании одинаковы, а объём различается, и один переключатель на оба соврал бы.
export { UNIT_SYSTEMS, type UnitSystem } from "@/lib/units/convert";

export const MAX_NOTE = 2000;
/** Срок отказа и гарантии: больше десяти лет это опечатка, а не закон. */
const MAX_RETURN_DAYS = 365;
const MAX_WARRANTY_MONTHS = 120;

export type CountryProfileInput = {
  country?: unknown;
  active?: unknown;
  requiredMarks?: unknown;
  requiredLanguages?: unknown;
  requiresHsCode?: unknown;
  requiresOrigin?: unknown;
  minReturnDays?: unknown;
  minWarrantyMonths?: unknown;
  unitSystem?: unknown;
  cryptoRestricted?: unknown;
  note?: unknown;
  reviewedOn?: unknown;
  reviewedNote?: unknown;
};

export type CountryProfileData = {
  country: string;
  active: boolean;
  requiredMarks: string[];
  requiredLanguages: string[];
  requiresHsCode: boolean;
  requiresOrigin: boolean;
  minReturnDays: number | null;
  minWarrantyMonths: number | null;
  unitSystem: UnitSystem;
  cryptoRestricted: boolean;
  note: string | null;
  reviewedOn: Date | null;
  reviewedNote: string | null;
};

export type ProfileReason =
  | "country_invalid"
  | "mark_invalid"
  | "language_invalid"
  | "return_invalid"
  | "warranty_invalid"
  | "unit_invalid"
  | "note_too_long"
  | "reviewed_invalid";

function text(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function bool(v: unknown): boolean {
  return v === true || v === "true" || v === "on" || v === 1 || v === "1";
}

/**
 * Целое из поля формы. Пустое поле — «не знаем», а не ноль: ноль объявлял бы, что страна
 * законного срока не даёт вовсе (правило BD «пустое поле снимает ставку, а не пишет ноль»).
 */
function count(v: unknown, max: number): { ok: true; value: number | null } | { ok: false } {
  const raw = text(v);
  if (!raw) return { ok: true, value: null };
  if (!/^\d{1,4}$/.test(raw)) return { ok: false };
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > max) return { ok: false };
  return { ok: true, value: n };
}

export function isCountryCode(value: unknown): value is string {
  return typeof value === "string" && COUNTRIES.some((c) => c.code === value.trim().toUpperCase());
}

export function validateCountryProfile(
  input: CountryProfileInput,
): { ok: true; data: CountryProfileData } | { ok: false; reason: ProfileReason } {
  const country = text(input.country).toUpperCase();
  if (!isCountryCode(country)) return { ok: false, reason: "country_invalid" };

  const marksRaw = Array.isArray(input.requiredMarks) ? input.requiredMarks : [];
  const marks: string[] = [];
  for (const m of marksRaw) {
    const key = text(m);
    if (!key) continue;
    // «Другое» требованием платформы не бывает: требовать знак, которого мы не называем,
    // значит требовать неизвестно что.
    if (!(REQUIRABLE_MARKS as readonly string[]).includes(key)) return { ok: false, reason: "mark_invalid" };
    if (!marks.includes(key)) marks.push(key);
  }

  const langsRaw = Array.isArray(input.requiredLanguages) ? input.requiredLanguages : [];
  const langs: string[] = [];
  for (const l of langsRaw) {
    const key = text(l).toLowerCase();
    if (!key) continue;
    // Язык маркировки сверяется с языком паспорта (`Product.language`), а он из нашего
    // списка локалей: требовать язык, которого паспорт не умеет назвать, бессмысленно.
    if (!(SUPPORTED_LOCALES as readonly string[]).includes(key)) return { ok: false, reason: "language_invalid" };
    if (!langs.includes(key)) langs.push(key);
  }

  const ret = count(input.minReturnDays, MAX_RETURN_DAYS);
  if (!ret.ok) return { ok: false, reason: "return_invalid" };
  const war = count(input.minWarrantyMonths, MAX_WARRANTY_MONTHS);
  if (!war.ok) return { ok: false, reason: "warranty_invalid" };

  const unit = text(input.unitSystem) || "METRIC";
  if (!(UNIT_SYSTEMS as readonly string[]).includes(unit)) return { ok: false, reason: "unit_invalid" };

  const note = text(input.note);
  if (note.length > MAX_NOTE) return { ok: false, reason: "note_too_long" };

  let reviewedOn: Date | null = null;
  const reviewedRaw = text(input.reviewedOn);
  if (reviewedRaw) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(reviewedRaw)) return { ok: false, reason: "reviewed_invalid" };
    const d = new Date(`${reviewedRaw}T00:00:00.000Z`);
    if (Number.isNaN(d.getTime())) return { ok: false, reason: "reviewed_invalid" };
    reviewedOn = d;
  }
  const reviewedNote = text(input.reviewedNote);

  return {
    ok: true,
    data: {
      country,
      active: bool(input.active),
      requiredMarks: marks,
      requiredLanguages: langs,
      requiresHsCode: bool(input.requiresHsCode),
      requiresOrigin: bool(input.requiresOrigin),
      minReturnDays: ret.value,
      minWarrantyMonths: war.value,
      unitSystem: unit as UnitSystem,
      cryptoRestricted: bool(input.cryptoRestricted),
      note: note || null,
      reviewedOn,
      reviewedNote: reviewedNote || null,
    },
  };
}

/**
 * Поля, правка которых меняет требования к продавцу. Правка заметки, галочки единиц и
 * штампа проверки задач никому не заводит: задача, присланная из-за правки пояснения,
 * приучила бы закрывать их не читая (правило AA о пустых строках отчёта).
 */
export function rulesChanged(before: CountryProfileData | null, after: CountryProfileData): boolean {
  if (!before) return after.active;
  const same =
    before.active === after.active &&
    before.requiresHsCode === after.requiresHsCode &&
    before.requiresOrigin === after.requiresOrigin &&
    before.minReturnDays === after.minReturnDays &&
    before.minWarrantyMonths === after.minWarrantyMonths &&
    before.requiredMarks.join(",") === after.requiredMarks.join(",") &&
    before.requiredLanguages.join(",") === after.requiredLanguages.join(",");
  return !same;
}

/**
 * Запись кода для человека: `8516.71`. Мир печатает HS группами 4+2, и живой прогон
 * показал, что «851671» подряд глазом не читается.
 */
export function formatHsCode(code: string | null | undefined): string | null {
  if (!code || !/^\d{6}$/.test(code)) return code ?? null;
  return `${code.slice(0, 4)}.${code.slice(4)}`;
}

/** Код HS: ровно шесть цифр. Национальные расширения в это поле не кладём (см. схему). */
export function parseHsCode(raw: unknown): { ok: true; value: string | null } | { ok: false } {
  const text6 = (typeof raw === "string" ? raw : "").replace(/[\s.]/g, "");
  if (!text6) return { ok: true, value: null };
  if (!/^\d{6}$/.test(text6)) return { ok: false };
  return { ok: true, value: text6 };
}
