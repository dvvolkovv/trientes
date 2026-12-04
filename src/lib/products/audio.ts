/**
 * Аудиоверсия паспорта по главам и каналы баннера-экрана (ТЗ WPP 5.1 и 10.1), слайс DL.
 *
 * До слайса паспорт озвучивал **браузер** (`speechSynthesis`, решение BB): голос
 * устройства читал подряд описание и применение — без глав, без перемотки, без фона и
 * без экрана блокировки. Серверный синтез у нас уже построен для рекламы (BZ), и платим
 * мы не за показ: запись делается один раз в кабинете и дальше это обычный mp3, который
 * отдаёт nginx.
 *
 * **Глав три, а не четыре.** Четвёртую главу ТЗ — «Условия у продавца» — синтезом не
 * делаем: её текст это живые числа предложения (цена, кэшбэк, адрес), они меняются
 * каждый день, и платный файл при каждой правке цены был бы либо сожжёнными деньгами,
 * либо устаревшей записью. Она есть на экране текстом и читается голосом устройства —
 * тем же путём, каким до слайса читался весь паспорт.
 *
 * **Строка на главу** (`@@unique(productId, chapter)`): правка «для кого»
 * переозвучивает одну главу, а не три. Платим за изменённое.
 */
import { createHash } from "node:crypto";
import { templateFor, type AttrValue } from "@/lib/products/templates";

/** Главы, которые синтезируются и хранятся файлом. */
export const AUDIO_CHAPTERS = ["WHAT", "WHO", "HOW"] as const;
export type AudioChapter = (typeof AUDIO_CHAPTERS)[number];

export function isAudioChapter(v: unknown): v is AudioChapter {
  return typeof v === "string" && (AUDIO_CHAPTERS as readonly string[]).includes(v);
}

/**
 * Потолок озвучек в сутки на предприятие. Число то же, что у рекламы (BZ): работа
 * одинаковая, и второй порог означал бы два правила на один расход.
 */
export const PRODUCT_VOICE_PER_DAY = 30;

/** Потолок текста главы. Длинную главу не дослушивают, а платим мы по знакам. */
export const AUDIO_CHAPTER_CHARS = 2400;

/** Своя запись автора: mp3 до 12 МБ — глава, а не альбом. */
export const MAX_AUDIO_BYTES = 12 * 1024 * 1024;

/**
 * Атрибуты, из которых складывается глава «Для кого». Ключи — из шаблонов DG; порядок
 * задан здесь, а не перебором шаблона: «кому подходит» должно прозвучать раньше, чем
 * «кому нельзя».
 */
const WHO_KEYS = ["forWhom", "level", "skinType", "fits", "audience", "contraindications"] as const;

/** Атрибут, который в главе «Как пользоваться» уточняет применение. */
const HOW_KEYS = ["bringWith", "storage", "care"] as const;

export type AudioSource = {
  name: string;
  brand?: string | null;
  description?: string | null;
  usage?: string | null;
  kind: string;
  category: string;
  attributes: readonly AttrValue[];
};

/**
 * Слова для значения атрибута на языке паспорта. Страница знает их из переводов, а
 * воркер и маршрут — через `rawMessage`; поэтому текст главы принимает готовый
 * словарь, а не лезет за ним сам: у чистой функции запросов быть не должно.
 */
export type AttrWords = {
  label: (key: string) => string;
  value: (key: string, value: string) => string;
  unit: (unit: string) => string;
};

/**
 * Склейка кусков главы в речь. Точку ставим только там, где её нет: «до начала.. коврик»
 * синтез читает как заикание, и это слышно (поймано тестом, а не на слух).
 */
function speak(parts: readonly string[]): string {
  const out: string[] = [];
  for (const raw of parts) {
    const part = raw.trim();
    if (!part) continue;
    out.push(/[.!?…:;]$/.test(part) ? part : `${part}.`);
  }
  // Последняя точка остаётся: с ней фраза не висит в воздухе.
  return out.join(" ");
}

function attrLine(a: AttrValue, words: AttrWords, unit: string | undefined): string {
  const value = words.value(a.key, a.value);
  const tail = unit ? `${value} ${words.unit(unit)}` : value;
  return `${words.label(a.key)}: ${tail}`;
}

/**
 * Текст одной главы. Пусто — главы нет вовсе: пустая запись и отсутствие записи для
 * слушателя одно и то же, а файл на полторы секунды тишины мы бы продали за правду.
 */
export function chapterText(chapter: AudioChapter, src: AudioSource, words: AttrWords): string {
  const units = new Map(templateFor(src.kind, src.category).map((f) => [f.key, f.unit] as const));
  const byKey = new Map(src.attributes.filter((a) => a.value.trim()).map((a) => [a.key, a] as const));
  const pick = (keys: readonly string[]) =>
    keys.map((k) => byKey.get(k)).filter((a): a is AttrValue => Boolean(a));

  if (chapter === "WHAT") {
    const head = [src.name.trim(), (src.brand ?? "").trim()].filter(Boolean).join(", ");
    return speak([head, src.description ?? ""]).slice(0, AUDIO_CHAPTER_CHARS);
  }
  if (chapter === "WHO") {
    return speak(pick(WHO_KEYS).map((a) => attrLine(a, words, units.get(a.key) ?? a.unit))).slice(
      0,
      AUDIO_CHAPTER_CHARS,
    );
  }
  const extra = pick(HOW_KEYS).map((a) => attrLine(a, words, units.get(a.key) ?? a.unit));
  return speak([src.usage ?? "", ...extra]).slice(0, AUDIO_CHAPTER_CHARS);
}

/** Главы, у которых есть что читать. Порядок — рассказом: что это, для кого, как. */
export function availableChapters(src: AudioSource, words: AttrWords): AudioChapter[] {
  return AUDIO_CHAPTERS.filter((c) => chapterText(c, src, words).length > 0);
}

/** Отпечаток текста: по нему видно, что запись сделана по прежним словам. */
export function audioTextHash(text: string): string {
  return createHash("sha256").update(text.trim()).digest("hex").slice(0, 32);
}

/**
 * Запись отстала от текста. Отпечатка нет вовсе (своя запись автора или строка старого
 * вида) — не отстала: мы не знаем, по какому тексту её читали, и обвинять её нельзя.
 */
export function audioStale(row: { textHash: string | null }, text: string): boolean {
  if (!row.textHash) return false;
  return row.textHash !== audioTextHash(text);
}

/**
 * Адрес записи — только из нашего корня этого предприятия (приём `isOwnMedia` в BY):
 * чужой адрес исчезнет в день, когда его уберут, и унесёт с собой главу.
 */
export function isOwnProductMedia(url: string, companyId: string): boolean {
  return url.startsWith(`/uploads/products/${companyId}/`) && !url.includes("..");
}

/**
 * Каналы баннера-экрана (ТЗ 10.1). Пустой канал не рисуется вовсе: кнопка, за которой
 * нет материала, — обещание, а не кнопка (правило BI).
 *
 * «Отзывы» появились в слайсе DM вместе с самими отзывами — ровно та кнопка, за которой
 * в DL не было содержимого. «3D/AR» по-прежнему нет честно: ни одной модели в проекте.
 */
export const SCREEN_CHANNELS = ["overview", "listen", "usage", "manual", "reviews", "promo"] as const;
export type ScreenChannel = (typeof SCREEN_CHANNELS)[number];

export function isScreenChannel(v: unknown): v is ScreenChannel {
  return typeof v === "string" && (SCREEN_CHANNELS as readonly string[]).includes(v);
}

export function screenChannels(input: {
  photoCount: number;
  hasVideo: boolean;
  audioCount: number;
  hasUsage: boolean;
  manualCount: number;
  reviewPhotoCount?: number;
  promoCount: number;
}): ScreenChannel[] {
  const out: ScreenChannel[] = [];
  if (input.photoCount > 0 || input.hasVideo) out.push("overview");
  if (input.audioCount > 0) out.push("listen");
  if (input.hasUsage) out.push("usage");
  if (input.manualCount > 0) out.push("manual");
  if ((input.reviewPhotoCount ?? 0) > 0) out.push("reviews");
  if (input.promoCount > 0) out.push("promo");
  return out;
}

/**
 * Какой канал показать первым. Адресный (`?screen=listen`) сильнее умолчания — ТЗ
 * просит, чтобы пересланная ссылка открывала карточку сразу на нужной кнопке; канала,
 * которого у этого паспорта нет, в адресе не слушаем (иначе экран пустой).
 */
export function initialChannel(available: readonly ScreenChannel[], asked?: string | null): ScreenChannel | null {
  if (available.length === 0) return null;
  if (isScreenChannel(asked) && available.includes(asked)) return asked;
  return available[0];
}
