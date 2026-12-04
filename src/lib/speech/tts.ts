/**
 * Единственная дверь к чужому синтезу речи. Выделена в слайсе DL: озвучка рекламы (BZ)
 * и аудиоверсия паспорта читают одну и ту же службу одним и тем же способом, и вторая
 * копия вызова разошлась бы с первой в первый же день — по сроку, по модели или по
 * разбору отказа (болезнь списка локалей из уборки AU).
 *
 * Интонация задаётся `instructions`: без них `gpt-4o-mini-tts` читает ровно, одной
 * высотой, как диктор автоответчика. Что именно сказать модели — дело вызывающего:
 * реклама и паспорт читаются по-разному.
 */
const API = "https://api.openai.com/v1/audio/speech";
const MODEL = process.env.OPENAI_TTS_MODEL ?? "gpt-4o-mini-tts";
/** Запись короткая, но модель считает её целиком — срок щедрее обычных восьми секунд. */
const TIMEOUT_MS = 60_000;

export type SpeechFailure = "not_configured" | "too_long" | "empty" | "upstream" | "timeout";
export type SpeechResult = { ok: true; bytes: Buffer } | { ok: false; reason: SpeechFailure };

/** Общие правила чтения вслух — они одинаковы для любого нашего текста. */
export const SPEECH_COMMON = [
  "Читай так, как прочитал бы живой человек вслух, а не диктор автоответчика.",
  "Держи естественную мелодику: вниз в конце утверждения, вверх в конце вопроса.",
  "Короткая пауза на точке, чуть длиннее между смысловыми кусками.",
  "Числа, названия и цену произноси отчётливо — ради них текст и слушают.",
  "Ничего не добавляй от себя и не читай служебных пометок.",
].join(" ");

export async function synthesizeSpeech(input: {
  text: string;
  voice: string;
  instructions: string;
  maxChars: number;
  fetchImpl?: typeof fetch;
}): Promise<SpeechResult> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return { ok: false, reason: "not_configured" };

  const text = input.text.trim();
  if (!text) return { ok: false, reason: "empty" };
  if (text.length > input.maxChars) return { ok: false, reason: "too_long" };

  const call = input.fetchImpl ?? fetch;
  try {
    const res = await call(API, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: MODEL,
        voice: input.voice,
        input: text,
        instructions: input.instructions,
        response_format: "mp3",
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false, reason: "upstream" };
    const bytes = Buffer.from(await res.arrayBuffer());
    // Пустой ответ ответом не считается: файл на ноль байт отдался бы тишиной.
    if (bytes.length === 0) return { ok: false, reason: "upstream" };
    return { ok: true, bytes };
  } catch (e) {
    return { ok: false, reason: (e as Error)?.name === "TimeoutError" ? "timeout" : "upstream" };
  }
}
