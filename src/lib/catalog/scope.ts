/**
 * «Где смотрим» — первый шаг каталога. Слайс FW.
 * Спека `docs/superpowers/specs/2026-12-12-catalog-steps-country-design.md`.
 *
 * Всё чистое. Решения, которые стоит помнить:
 *
 * - **Три источника страны и жёсткий порядок их силы:** выбор в адресе → cookie →
 *   догадка по адресу посетителя. Выбор человека старше нашей догадки всегда: VPN и
 *   мобильный оператор отдают чужую страну, и спорить с человеком о том, где он
 *   находится, нам нечем.
 * - **Не знаем — весь мир, а не выдуманная страна** (правило BD: «не названо» и «ноль» —
 *   разные вещи). Каталог не прячет мир, а показывает своё ближе.
 * - **Негодный код — это «не выбрано»**, а не пустой список (правило DC): адрес правят
 *   руками, и пустая страница читалась бы как «тут ничего нет».
 * - **Отбор по стране — правило `effectiveSellCountries` слайса EG**, выраженное условием
 *   запроса: страны предложения, а пустой список означает страну предприятия. Второго
 *   правила об одном не заводим (болезнь своей копии локалей из уборки AU).
 */
import type { Prisma } from "@prisma/client";
import { isCountryCode } from "@/lib/export-control/rules";

/** Значение cookie, которым человек сказал «показывай весь мир». */
export const SCOPE_WORLD = "WORLD";
/** Сторож: город — свободная строка человека, в запрос она идёт точным совпадением. */
export const MAX_CITY = 80;

export type ScopeMode = "world" | "country";
export type ScopeParams = { mode: ScopeMode | null; country: string | null; city: string | null };
export type ScopeSource = "param" | "cookie" | "guess" | "none";
export type Scope = { mode: ScopeMode; country: string | null; city: string | null; source: ScopeSource };

function one(raw: string | string[] | undefined): string {
  return (Array.isArray(raw) ? (raw[0] ?? "") : (raw ?? "")).trim();
}

/** Что сказал адрес страницы. Город без страны ничего не значит: он живёт внутри страны. */
export function parseScopeParams(raw: Record<string, string | string[] | undefined>): ScopeParams {
  const scope = one(raw.scope).toLowerCase();
  if (scope === "world") return { mode: "world", country: null, city: null };
  const code = one(raw.country).toUpperCase();
  if (!isCountryCode(code)) return { mode: null, country: null, city: null };
  const city = one(raw.city).slice(0, MAX_CITY);
  return { mode: "country", country: code, city: city || null };
}

/** Страна из cookie: `WORLD` — осознанный выбор смотреть весь мир, код — страна. */
export function parseScopeCookie(raw: string | null | undefined): ScopeParams | null {
  const text = (raw ?? "").trim().toUpperCase();
  if (!text) return null;
  if (text === SCOPE_WORLD) return { mode: "world", country: null, city: null };
  return isCountryCode(text) ? { mode: "country", country: text, city: null } : null;
}

export function resolveScope(opts: {
  param: ScopeParams | null;
  cookie: string | null;
  guess: string | null;
}): Scope {
  if (opts.param && opts.param.mode) {
    return { mode: opts.param.mode, country: opts.param.country, city: opts.param.city, source: "param" };
  }
  const cookie = parseScopeCookie(opts.cookie);
  if (cookie && cookie.mode) {
    return { mode: cookie.mode, country: cookie.country, city: null, source: "cookie" };
  }
  const guess = (opts.guess ?? "").trim().toUpperCase();
  if (isCountryCode(guess)) return { mode: "country", country: guess, city: null, source: "guess" };
  return { mode: "world", country: null, city: null, source: "none" };
}

/**
 * Условие «предложение продаётся в этой стране». Пустой список стран у предложения
 * законен и означает страну предприятия — так же, как его читает `effectiveSellCountries`.
 */
export function scopeWhereCountry(country: string): Prisma.ProductOfferWhereInput {
  return {
    OR: [
      { sellCountries: { has: country } },
      {
        sellCountries: { isEmpty: true },
        company: { OR: [{ countryCode: country }, { countryCode: null, country }] },
      },
    ],
  };
}
