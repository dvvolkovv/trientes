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
  "es-419",
  "es-MX",
  "pt-PT",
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
  "es-419": "Español (Latinoamérica)",
  "es-MX": "Español (México)",
  "pt-PT": "Português (Portugal)",
};

/**
 * Варианты одного языка: основа плюс отличия (этап 7 ТЗ аналитика).
 *
 * Испанский Латинской Америки и Мексики и португальский Португалии — не новые
 * языки, а региональные варианты уже переведённых. Три полные копии по двенадцать
 * тысяч строк разошлись бы с основой со второй правки, поэтому вариант хранит
 * только то, что в регионе говорят иначе (`scripts/i18n/variants/<locale>.json`), а
 * полный словарь `messages/<locale>.json` собирается из основы и отличий скриптом
 * `scripts/i18n/variants.ts` и сверяется тестом (`tests/locale-variants.test.ts`).
 *
 * Цепочка может быть длиннее одного шага: Мексика наследует от Латинской Америки,
 * а та — от общего испанского.
 */
export const LOCALE_BASE: Partial<Record<Locale, Locale>> = {
  "es-419": "es",
  "es-MX": "es-419",
  "pt-PT": "pt-BR",
};

/** Вариант языка — у него есть основа. */
export function isVariantLocale(locale: string): boolean {
  return LOCALE_BASE[locale as Locale] !== undefined;
}

/** Цепочка от варианта к его корню: `es-MX` → `["es-MX", "es-419", "es"]`. */
export function localeChain(locale: Locale): Locale[] {
  const out: Locale[] = [locale];
  let cur = LOCALE_BASE[locale];
  while (cur && !out.includes(cur)) {
    out.push(cur);
    cur = LOCALE_BASE[cur];
  }
  return out;
}

/** Корень цепочки: язык, у которого есть собственный полный перевод. */
export function localeRoot(locale: string): string {
  if (!(SUPPORTED_LOCALES as readonly string[]).includes(locale)) return locale;
  const chain = localeChain(locale as Locale);
  return chain[chain.length - 1];
}

/**
 * Язык машинного перевода содержимого (описаний монет, прозы предприятий).
 *
 * Испанские варианты читают прозу общего испанского: разница между Мадридом и
 * Мехико в описании монеты — пара слов, а платить за третий перевод каждой
 * карточки (и греть его ночью) незачем. Португальский Португалии отличается от
 * бразильского всерьёз — у него свой перевод.
 */
export function contentLocale(locale: string): string {
  return locale === "es-419" || locale === "es-MX" ? "es" : locale;
}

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
  "es-419": "es-US",
  "es-MX": "es-MX",
  "pt-PT": "pt-PT",
};

export function speechLang(locale: string): string {
  return SPEECH_LANG[locale as Locale] ?? locale;
}

/** Непроверенное значение (из базы, из тела запроса) → поддерживаемая локаль. */
export function pickLocale(value: unknown): Locale {
  return SUPPORTED_LOCALES.includes(value as Locale) ? (value as Locale) : DEFAULT_LOCALE;
}
