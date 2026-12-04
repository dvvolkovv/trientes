/**
 * Состояние аудиоверсии паспорта: какие главы есть, что в них читается и отстала ли
 * запись от текста (слайс DL).
 *
 * Считает **одна** функция на три места — страница покупателя, студия в кабинете и
 * маршрут озвучки: расходись они, продавец записывал бы один текст, а покупатель
 * слушал бы другой (болезнь двух сборок одной витрины, живой прогон BX).
 */
import { prisma } from "@/lib/prisma";
import {
  AUDIO_CHAPTERS, audioStale, chapterText, type AudioChapter, type AudioSource,
} from "@/lib/products/audio";
import { audioWordsFor } from "@/lib/products/audio-words";

export type AudioRow = {
  chapter: AudioChapter;
  url: string;
  generated: boolean;
  voice: string | null;
  style: string | null;
  textHash: string | null;
  language: string;
  bytes: number | null;
  updatedAt: Date;
};

export type ChapterState = {
  chapter: AudioChapter;
  /** Текст, который читается голосом, — он же субтитры на экране. */
  text: string;
  row: AudioRow | null;
  /** Запись есть, но сделана по прежним словам. Своя запись автора так не судится. */
  stale: boolean;
};

export function attributesOfRaw(raw: unknown): { key: string; value: string; unit?: string }[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Record<string, unknown>[])
    .filter((r) => r && typeof r.key === "string" && typeof r.value === "string")
    .map((r) => ({
      key: String(r.key),
      value: String(r.value),
      unit: typeof r.unit === "string" ? r.unit : undefined,
    }));
}

export function audioSourceOf(product: {
  name: string;
  brand: string | null;
  description: string;
  usage: string | null;
  kind: string;
  category: string;
  attributes: unknown;
}): AudioSource {
  return {
    name: product.name,
    brand: product.brand,
    description: product.description,
    usage: product.usage,
    kind: product.kind,
    category: product.category,
    attributes: attributesOfRaw(product.attributes),
  };
}

export async function readAudioState(
  productId: string,
  product: Parameters<typeof audioSourceOf>[0] & { language: string },
): Promise<ChapterState[]> {
  const [rows, words] = await Promise.all([
    prisma.productAudio.findMany({
      where: { productId },
      select: {
        chapter: true, url: true, generated: true, voice: true, style: true,
        textHash: true, language: true, bytes: true, updatedAt: true,
      },
    }),
    audioWordsFor(product.language),
  ]);
  const byChapter = new Map(rows.map((r) => [r.chapter, r as AudioRow]));
  const src = audioSourceOf(product);

  return AUDIO_CHAPTERS.map((chapter) => {
    const text = chapterText(chapter, src, words);
    const row = byChapter.get(chapter) ?? null;
    return {
      chapter,
      text,
      row,
      // Присланную продавцом запись нашим текстом не судим: это его голос и его дело.
      stale: row !== null && row.generated && audioStale(row, text),
    };
  }).filter((c) => c.text.length > 0 || c.row !== null);
}

/** Главы, которые покупателю действительно есть чем послушать. */
export function playable(states: readonly ChapterState[]): ChapterState[] {
  return states.filter((c) => c.row !== null);
}
