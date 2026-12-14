/**
 * Распознавание речи для голосового ввода (слайс GJ).
 *
 * Расшифровывает **служба** (`whisper-1`), а не браузер: браузерного распознавания нет
 * в Firefox вовсе, и кнопка, которой у половины людей не будет, — обманка (правило BI).
 * В полях паспорта браузерная диктовка остаётся как была (решение BB-2: платный вызов на
 * каждую фразу каждого мерчанта), а здесь речь превращается в текст один раз за нажатие.
 *
 * **Язык не навязываем** (ТЗ: «автоопределение языка речи»): служба определяет его сама и
 * возвращает своим именем («russian»), на нём же потом правит модель. Своей таблицы
 * языков не держим — тот же разбор, которым BN отказался держать список часовых зон.
 *
 * **Аудио никуда не пишется:** файл живёт в памяти запроса и уходит вместе с ответом
 * (ТЗ: «аудио используется только для распознавания и не хранится после отправки»).
 * Хочет приложить — прикладывает той же дверью вложений, что и голосовое сообщение (FP).
 */

import { VOICE_MAX_BYTES, type VoiceFailure } from "@/lib/voice/rules";

const API = "https://api.openai.com/v1/audio/transcriptions";
const MODEL = process.env.VOICE_TRANSCRIBE_MODEL ?? "whisper-1";
/** Минута речи расшифровывается за пару секунд; запас — на медленную сеть. */
const TIMEOUT_MS = 60_000;
/**
 * Короче этого записи не бывает у сказанного слова: на тишине служба иногда
 * «узнаёт» дежурную фразу, и своего списка таких фраз мы не держим (ложный отказ хуже
 * пропущенного — разбор DQ). Отсекаем по длительности, а не по тексту.
 */
const MIN_SECONDS = 0.7;

export type TranscribeResult =
  | { ok: true; text: string; language: string | null; seconds: number | null }
  | { ok: false; reason: VoiceFailure };

/** Разбор ответа службы — чистый, потому что в нём охранники. */
export function parseTranscript(raw: unknown): TranscribeResult {
  if (!raw || typeof raw !== "object") return { ok: false, reason: "unreadable" };
  const obj = raw as Record<string, unknown>;
  if (typeof obj.text !== "string") return { ok: false, reason: "unreadable" };
  const seconds = typeof obj.duration === "number" && Number.isFinite(obj.duration) ? obj.duration : null;
  const language = typeof obj.language === "string" && obj.language.trim() ? obj.language.trim() : null;
  const text = obj.text.replace(/\s+/g, " ").trim();
  if (seconds !== null && seconds < MIN_SECONDS) return { ok: false, reason: "empty" };
  if (!text) return { ok: false, reason: "empty" };
  return { ok: true, text, language, seconds };
}

export async function transcribeAudio(input: {
  bytes: Uint8Array;
  filename: string;
  mime: string;
  fetchImpl?: typeof fetch;
}): Promise<TranscribeResult> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return { ok: false, reason: "not_configured" };
  if (input.bytes.byteLength === 0) return { ok: false, reason: "empty" };
  if (input.bytes.byteLength > VOICE_MAX_BYTES) return { ok: false, reason: "too_large" };

  const form = new FormData();
  form.set("file", new Blob([input.bytes as BlobPart], { type: input.mime }), input.filename);
  form.set("model", MODEL);
  // Подробный вид нужен ради языка и длительности: по ним работают оба охранника.
  form.set("response_format", "verbose_json");

  const call = input.fetchImpl ?? fetch;
  try {
    const res = await call(API, {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false, reason: "upstream" };
    return parseTranscript(await res.json());
  } catch (error) {
    const name = (error as { name?: string } | null)?.name;
    return { ok: false, reason: name === "TimeoutError" || name === "AbortError" ? "timeout" : "upstream" };
  }
}
