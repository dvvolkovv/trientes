/**
 * Озвучка главы паспорта нашим синтезом (слайс DL).
 *
 * Паспорт читается иначе, чем реклама: это описание вещи, а не обращение к покупателю,
 * и рекламная интонация тут вредна — человек слушает состав, размер и условия. Поэтому
 * инструкция своя, а служба и разбор отказа общие (`src/lib/speech/tts.ts`).
 */
import type { AdVoice, AdVoiceStyle } from "@/lib/ads/rules";
import { AUDIO_CHAPTER_CHARS, type AudioChapter } from "@/lib/products/audio";
import { SPEECH_COMMON, synthesizeSpeech, type SpeechResult } from "@/lib/speech/tts";

const STYLE: Record<AdVoiceStyle, string> = {
  calm: "Спокойно и внятно, как объясняет знающий продавец. Без нажима и без рекламных интонаций.",
  bright: "Приветливо и живо, с теплом в голосе, но без рекламного напора.",
  solemn: "Неторопливо и уважительно, как читают описание вещи, за которую отвечают.",
};

/** Чем занята глава — модель читает её ровнее, когда знает, что это за кусок. */
const CHAPTER: Record<AudioChapter, string> = {
  WHAT: "Это глава «Что это»: название и описание позиции.",
  WHO: "Это глава «Для кого»: кому подходит, какой уровень и кому не подходит. Перечисление читай раздельно.",
  HOW: "Это глава «Как пользоваться»: порядок действий и уход. Шаги читай раздельно, с паузой между ними.",
};

export async function synthesizeChapter(input: {
  chapter: AudioChapter;
  text: string;
  voice: AdVoice;
  style: AdVoiceStyle;
  /** Язык паспорта, а не страницы: описание написано продавцом на своём языке. */
  language: string;
  fetchImpl?: typeof fetch;
}): Promise<SpeechResult> {
  return synthesizeSpeech({
    text: input.text,
    voice: input.voice,
    instructions: `${SPEECH_COMMON} ${STYLE[input.style]} ${CHAPTER[input.chapter]} Язык текста: ${input.language}.`,
    maxChars: AUDIO_CHAPTER_CHARS,
    fetchImpl: input.fetchImpl,
  });
}
