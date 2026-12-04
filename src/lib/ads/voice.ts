/**
 * Озвучка рекламного материала нашим синтезом (слайс BZ).
 *
 * Слайс BY отказал серверному синтезу — «платный вызов на каждый материал и каждый
 * язык». Решение владельца этот отказ отменяет, но платим мы по-прежнему не за показ:
 * запись делается **один раз в студии** и дальше это обычный mp3, который отдаёт
 * nginx. То есть цена — по одной на материал, а не по одной на посетителя.
 *
 * Сам вызов службы живёт в `src/lib/speech/tts.ts` (слайс DL): его же читает
 * аудиоверсия паспорта, и второй копии вызова в проекте нет.
 */

import { AD_BODY_MAX, type AdVoice, type AdVoiceStyle } from "@/lib/ads/rules";
import { SPEECH_COMMON, synthesizeSpeech, type SpeechResult } from "@/lib/speech/tts";

/** Манера чтения словами. Выбор продавца, а не наша догадка по виду материала. */
const STYLE: Record<AdVoiceStyle, string> = {
  calm: "Спокойно, доброжелательно и ясно, как говорит продавец, которому доверяют. Без нажима и без спешки.",
  bright: "Бодро и тепло, с лёгкой улыбкой в голосе, как хорошая новость. Живой темп, но без тараторенья.",
  solemn: "Торжественно и неторопливо, с уважением к слушателю, как приглашение на важное событие.",
};

export type VoiceResult = SpeechResult;

/** Текст, который слышит человек: заголовок и тело — то же, что читает браузерный синтез. */
export function adSpeechText(title: string, body: string | null | undefined): string {
  return [title.trim(), (body ?? "").trim()].filter(Boolean).join(". ");
}

export async function synthesizeAdVoice(input: {
  title: string;
  body: string | null | undefined;
  voice: AdVoice;
  style: AdVoiceStyle;
  /** Язык материала — в подсказке моделью он слышен лучше, чем угадан по буквам. */
  language: string;
  fetchImpl?: typeof fetch;
}): Promise<VoiceResult> {
  return synthesizeSpeech({
    text: adSpeechText(input.title, input.body),
    voice: input.voice,
    instructions: `${SPEECH_COMMON} ${STYLE[input.style]} Язык текста: ${input.language}.`,
    // Потолок текста тот же, что у самого материала: длинную рекламу не дослушивают.
    maxChars: AD_BODY_MAX + 120,
    fetchImpl: input.fetchImpl,
  });
}
