export const SUPPORTED_LOCALES = [
  "en",
  "ru",
  "zh-CN",
  "es",
  "ja",
  "ko",
  "de",
  "fr",
  "pt-BR",
  "tr",
  "hr",
  "sk",
  "ar",
  "pl",
  "it",
  "he",
  "id",
  "eu",
] as const;

export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";

export const LOCALE_LABELS: Record<Locale, string> = {
  en: "English",
  ru: "Русский",
  "zh-CN": "中文",
  es: "Español",
  ja: "日本語",
  ko: "한국어",
  de: "Deutsch",
  fr: "Français",
  "pt-BR": "Português (BR)",
  tr: "Türkçe",
  hr: "Hrvatski",
  sk: "Slovenčina",
  ar: "العربية",
  pl: "Polski",
  it: "Italiano",
  he: "עברית",
  id: "Bahasa Indonesia",
  eu: "Euskara",
};

/**
 * Языки с письмом справа налево (ТЗ 21).
 *
 * Направление — свойство языка, а не настройка человека: переключателя «писать справа
 * налево» нет и быть не должно. Список живёт рядом с локалями по той же причине, что и
 * голоса: своя копия списка в коде уже однажды отставала на язык (уборка AU).
 */
export const RTL_LOCALES: readonly Locale[] = ["ar", "he"];

export type TextDir = "ltr" | "rtl";

/** Направление письма страницы. Незнакомое значение читается как `ltr`. */
export function localeDir(locale: string): TextDir {
  return (RTL_LOCALES as readonly string[]).includes(locale) ? "rtl" : "ltr";
}

/**
 * Локаль для `Intl`: та же, но с латинскими цифрами там, где язык по умолчанию даёт
 * свои.
 *
 * `Intl` для арабского отдаёт арабо-индийские цифры (`٠١٢٣`), и это верная арабская
 * типографика — но у нас цены и количества набраны классом `.num` шрифтом JetBrains
 * Mono, у которого таких глифов нет вовсе: цифры поехали бы запасным шрифтом, а
 * табличное выравнивание сломалось. Плюс эти числа сравнивают и копируют. Поэтому
 * просим `-u-nu-latn`; календарь остаётся григорианским.
 */
export function intlLocale(locale: string): string {
  return locale === "ar" ? "ar-u-nu-latn" : locale;
}

/**
 * Язык голосовых подсказок навигатора.
 *
 * Код локали интерфейса голосу не годится как есть: браузеру нужен полный тег
 * BCP-47, иначе на голом `ru` или `pt` он берёт случайный голос из семьи — а
 * бразильцу читать текст португальским из Лиссабона так же неуютно, как
 * наоборот. Список живёт рядом с локалями, потому что разойтись им нельзя:
 * новый язык интерфейса без голоса — это немой навигатор.
 */
export const SPEECH_LANG: Record<Locale, string> = {
  en: "en-US",
  ru: "ru-RU",
  "zh-CN": "zh-CN",
  es: "es-ES",
  ja: "ja-JP",
  ko: "ko-KR",
  de: "de-DE",
  fr: "fr-FR",
  "pt-BR": "pt-BR",
  tr: "tr-TR",
  hr: "hr-HR",
  sk: "sk-SK",
  ar: "ar-SA",
  pl: "pl-PL",
  it: "it-IT",
  he: "he-IL",
  id: "id-ID",
  eu: "eu-ES",
};

export function speechLang(locale: string): string {
  return SPEECH_LANG[locale as Locale] ?? locale;
}

/** Непроверенное значение (из базы, из тела запроса) → поддерживаемая локаль. */
export function pickLocale(value: unknown): Locale {
  return SUPPORTED_LOCALES.includes(value as Locale) ? (value as Locale) : DEFAULT_LOCALE;
}
