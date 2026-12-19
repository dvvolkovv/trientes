/**
 * Имя страны на языке страницы — **одно** на проект.
 *
 * Считать его `Intl.DisplayNames` там, где придётся, нельзя: у Node и у
 * браузера свои версии ICU, и у части стран имена расходятся. Живой замер
 * 11 декабря на странице правки паспорта: сервер пишет «Фолклендские о-ва», а
 * браузер — «Фолклендские (Мальвинские) о-ва»; сервер «Гонконг (САР)», браузер
 * «Гонконг». Для React это расхождение текста при гидратации (ошибка #418,
 * записанная долгом в слайсах EP и ER), а для человека — два разных имени одной
 * страны на одном экране (слайс EI уже чинил это словами).
 *
 * Поэтому имя считает **сервер** и передаёт карту в браузер
 * (`CountryNamesProvider` в раскладке локали), а клиентские компоненты зовут
 * `useCountryName()`. Автор значения один (правило BI), и второй ICU в расчёт
 * не входит вовсе. Граница — `tests/country-names.test.ts`: `Intl.DisplayNames`
 * по регионам в клиентском файле не компилируется мимо.
 */

import { COUNTRIES, countryCodeFromName } from "@/lib/countries";

export type CountryNames = Record<string, string>;

/**
 * Имя одной страны: ICU языка страницы, а запас — английское имя реестра.
 *
 * Зовётся **только на сервере** (и в сборке карты ниже): в браузере имя берут
 * из карты.
 */
export function countryLabel(locale: string, code: string | null | undefined): string {
  const upper = (code ?? "").trim().toUpperCase();
  if (upper === "") return "";
  // Код вне реестра показываем как есть: ICU отвечает на `ZZ` заполнителем
  // «Неизвестный регион», и такая строка в карточке ничего не говорит человеку,
  // а мешает понять, что в базе лежит мусор.
  if (!COUNTRIES.some((c) => c.code === upper)) return upper;
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(upper) ?? fallback(upper);
  } catch {
    return fallback(upper);
  }
}

function fallback(code: string): string {
  return COUNTRIES.find((c) => c.code === code)?.name ?? code;
}

/** Карта всех стран реестра для языка страницы: её сервер отдаёт браузеру. */
export function countryNames(locale: string): CountryNames {
  const out: CountryNames = {};
  for (const c of COUNTRIES) out[c.code] = countryLabel(locale, c.code);
  return out;
}

/**
 * Имя страны там, где в базе лежит и код, и имя словом.
 *
 * Карточка предприятия хранит `countryCode` («AT») и `country` («Austria»):
 * второе записала форма, подставив английское имя реестра, и оно же выходило на
 * русский экран строкой «СТРАНА: Austria» (живой обход 19 декабря). Код —
 * факт, имя — показ, поэтому имя считаем по коду; кода нет — пробуем разобрать
 * сохранённое имя; не разобралось — показываем как есть (правило «чужое слово
 * честнее выдуманного»).
 */
export function countryLabelStored(
  locale: string,
  code: string | null | undefined,
  stored: string | null | undefined,
): string | null {
  const byCode = code ? countryLabel(locale, code) : "";
  if (byCode) return byCode;
  const guessed = countryCodeFromName(stored);
  if (guessed) return countryLabel(locale, guessed);
  const raw = (stored ?? "").trim();
  return raw === "" ? null : raw;
}
