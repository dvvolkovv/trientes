/**
 * Картинки товара с ИИ: вызовы чужой службы (слайс GL).
 *
 * Три шага и три разных вопроса (решение владельца):
 *   1. разобрать задание человека → `{action, prompt, changesProduct, note}`;
 *   2. нарисовать (Nano Banana);
 *   3. сверить результат с **исходным фото цепочки** → `{verdict, issues}`.
 *
 * Правила разбора ответов живут в `image-rules.ts` и накрыты тестом: платный вызов
 * защиту не проверяет, он только тратит деньги (приём DQ, GJ).
 *
 * **Ключ только заголовком** `x-goog-api-key` (решение владельца): в адресе он попадает
 * в журналы прокси и в ошибки библиотек. Отдельная переменная
 * `GEMINI_IMAGE_API_KEY` — ключ скриптов (`GEMINI_API_KEY`) не трогаем, у него свой
 * счёт и свои ограничения.
 *
 * Наружу в лог уходит **только** статус и наш код: ни адреса, ни заголовков, ни тела
 * запроса.
 */
import { avatarExtension } from "@/lib/avatar";
import {
  IMAGE_ISSUES_MAX,
  parsePlan,
  parseVerify,
  type ImageVerdict,
  type PlannedTask,
} from "@/lib/products/image-rules";

const API = "https://generativelanguage.googleapis.com/v1beta/models";

/**
 * Модель рисования. Умолчание — самая новая стабильная в вилке ~$0,034 за кадр 1K
 * (сверено по живому списку моделей 15.12.2026). `gemini-2.5-flash-image` не берём: её
 * отключают 15.03.2027.
 */
const IMAGE_MODEL = process.env.PRODUCT_IMAGE_MODEL ?? "gemini-nano-banana-3";
/** Текстовая — та же, что у переводов (решение владельца). */
const TEXT_MODEL =
  process.env.PRODUCT_IMAGE_TEXT_MODEL ?? process.env.TRANSLATE_GEMINI_MODEL ?? "gemini-3.6-flash";

/** Человек ждёт у экрана: разбор и сверка короткие, рисование — долгое. */
const TEXT_TIMEOUT_MS = 30_000;
const IMAGE_TIMEOUT_MS = 120_000;

export type AiFailure =
  | "not_configured"
  | "upstream"
  | "timeout"
  | "unreadable"
  | "bad_result"
  | "too_large"
  | "blocked";

export type ImageBytes = { bytes: Buffer; ext: "png" | "jpg" | "webp"; mime: string };

export function imageAiEnabled(): boolean {
  return Boolean(process.env.GEMINI_IMAGE_API_KEY);
}

export function imageModels(): { textModel: string; imageModel: string } {
  return { textModel: TEXT_MODEL, imageModel: IMAGE_MODEL };
}

type Part = { text: string } | { inline_data: { mime_type: string; data: string } };

async function call(
  model: string,
  body: Record<string, unknown>,
  timeoutMs: number,
): Promise<{ ok: true; data: unknown } | { ok: false; reason: AiFailure }> {
  const key = process.env.GEMINI_IMAGE_API_KEY;
  if (!key) return { ok: false, reason: "not_configured" };
  let res: Response;
  try {
    res = await fetch(`${API}/${model}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    // Ни адреса, ни ключа: в лог идёт только вид беды.
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    console.error("product_image_call_failed", timedOut ? "timeout" : "network");
    return { ok: false, reason: timedOut ? "timeout" : "upstream" };
  }
  if (!res.ok) {
    console.error("product_image_upstream", res.status, model);
    return { ok: false, reason: "upstream" };
  }
  const data = (await res.json().catch(() => null)) as unknown;
  if (!data) return { ok: false, reason: "unreadable" };
  return { ok: true, data };
}

function firstText(data: unknown): string | null {
  const parts = (data as { candidates?: { content?: { parts?: unknown[] } }[] })?.candidates?.[0]?.content
    ?.parts;
  if (!Array.isArray(parts)) return null;
  for (const p of parts) {
    const t = (p as { text?: unknown }).text;
    if (typeof t === "string" && t.trim()) return t;
  }
  return null;
}

function firstImage(data: unknown): ImageBytes | { error: AiFailure } {
  const parts = (data as { candidates?: { content?: { parts?: unknown[] } }[] })?.candidates?.[0]?.content
    ?.parts;
  if (!Array.isArray(parts)) return { error: "blocked" };
  for (const p of parts) {
    const inline =
      (p as { inlineData?: { data?: unknown } }).inlineData ??
      (p as { inline_data?: { data?: unknown } }).inline_data;
    const b64 = (inline as { data?: unknown } | undefined)?.data;
    if (typeof b64 !== "string" || !b64) continue;
    const bytes = Buffer.from(b64, "base64");
    // Что пришло — читаем по **первым байтам** тем же разбором, что аватар (правило BB):
    // «сохраним что отдали» означало бы положить в паспорт неизвестно что.
    const ext = avatarExtension(bytes.subarray(0, 16));
    if (!ext) return { error: "bad_result" };
    const mime = ext === "png" ? "image/png" : ext === "jpg" ? "image/jpeg" : "image/webp";
    return { bytes, ext, mime };
  }
  return { error: "blocked" };
}

const PLAN_SYSTEM = [
  "Ты помогаешь продавцу подготовить фотографию товара для каталога.",
  "На входе: задание продавца своими словами, название и описание товара, и (если правим) само фото.",
  "Верни строго JSON без пояснений:",
  '{"action":"edit"|"generate"|"refuse","prompt":"...","changesProduct":true|false,"note":"..."}',
  "prompt пиши ПО-АНГЛИЙСКИ, одной-двумя фразами, только латиницей: это задание для модели рисования.",
  "action=edit — если есть исходное фото и его надо изменить; generate — если картинку надо создать с нуля;",
  "refuse — если задание просит подделать документ, печать, сертификат или маркировку,",
  "нарисовать чужой товарный знак или логотип, лицо узнаваемого человека, или что-то запрещённое.",
  "changesProduct=true, если правка меняет САМ ТОВАР: цвет, форму, состав, надписи на упаковке,",
  "объём, количество, комплектность. Фон, свет, тени, кадрирование и чистота сцены товар не меняют.",
  "note — одна короткая фраза на языке продавца: причина отказа или что именно изменится в товаре.",
].join(" ");

const VERIFY_SYSTEM = [
  "Тебе дают два изображения одного товара: сначала исходное фото, затем переделанное.",
  "Ответь строго JSON без пояснений: {\"verdict\":\"intact\"|\"changed\"|\"unclear\",\"issues\":[\"...\"]}",
  "intact — товар тот же самый, изменились только фон, свет, тени или кадр.",
  "changed — изменился сам товар: цвет, форма, надписи, объём, количество, комплектность.",
  "unclear — по снимкам не разобрать.",
  `issues — до ${IMAGE_ISSUES_MAX} коротких фраз на языке продавца о том, что именно разошлось;`,
  "если товар тот же, верни пустой список.",
].join(" ");

/** Шаг 1: разобрать задание. */
export async function planImageTask(input: {
  instruction: string;
  productName: string;
  productDescription: string | null;
  locale: string;
  source: ImageBytes | null;
}): Promise<{ ok: true; value: PlannedTask } | { ok: false; reason: AiFailure }> {
  const parts: Part[] = [];
  if (input.source) {
    parts.push({
      inline_data: { mime_type: input.source.mime, data: input.source.bytes.toString("base64") },
    });
  }
  parts.push({
    text: [
      `Язык ответа для note: ${input.locale}.`,
      `Товар: ${input.productName}.`,
      input.productDescription ? `Описание: ${input.productDescription.slice(0, 1200)}.` : "",
      input.source ? "Исходное фото приложено." : "Исходного фото нет, картинку надо создать.",
      `Задание продавца: ${input.instruction}`,
    ]
      .filter(Boolean)
      .join("\n"),
  });

  const res = await call(
    TEXT_MODEL,
    {
      systemInstruction: { parts: [{ text: PLAN_SYSTEM }] },
      contents: [{ role: "user", parts }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
    },
    TEXT_TIMEOUT_MS,
  );
  if (!res.ok) return res;
  const text = firstText(res.data);
  if (!text) return { ok: false, reason: "unreadable" };
  const parsed = parsePlan(text);
  if (!parsed.ok) return { ok: false, reason: "unreadable" };
  return { ok: true, value: parsed.value };
}

/** Шаг 2: нарисовать. Есть исходник — правим его, нет — создаём с нуля. */
export async function drawImage(input: {
  prompt: string;
  source: ImageBytes | null;
}): Promise<{ ok: true; value: ImageBytes } | { ok: false; reason: AiFailure }> {
  const parts: Part[] = [];
  if (input.source) {
    parts.push({
      inline_data: { mime_type: input.source.mime, data: input.source.bytes.toString("base64") },
    });
  }
  parts.push({ text: input.prompt });

  const res = await call(
    IMAGE_MODEL,
    {
      contents: [{ role: "user", parts }],
      // Размер просим явно: цена кадра обязана быть предсказуемой (разбор в спеке).
      generationConfig: { responseModalities: ["TEXT", "IMAGE"], imageConfig: { imageSize: "1K" } },
    },
    IMAGE_TIMEOUT_MS,
  );
  if (!res.ok) return res;
  const img = firstImage(res.data);
  if ("error" in img) return { ok: false, reason: img.error };
  return { ok: true, value: img };
}

/** Шаг 3: сверить результат с исходным фото цепочки. */
export async function verifyImage(input: {
  original: ImageBytes;
  result: ImageBytes;
  locale: string;
}): Promise<{ verdict: ImageVerdict; issues: string[]; failed: AiFailure | null }> {
  const res = await call(
    TEXT_MODEL,
    {
      systemInstruction: { parts: [{ text: VERIFY_SYSTEM }] },
      contents: [
        {
          role: "user",
          parts: [
            { inline_data: { mime_type: input.original.mime, data: input.original.bytes.toString("base64") } },
            { inline_data: { mime_type: input.result.mime, data: input.result.bytes.toString("base64") } },
            { text: `Язык ответа: ${input.locale}.` },
          ],
        },
      ],
      generationConfig: { responseMimeType: "application/json", temperature: 0.1 },
    },
    TEXT_TIMEOUT_MS,
  );
  // Сверка не состоялась — это «не разобрать», а не «товар тот же»: рисунок у нас уже
  // есть, и терять его из-за молчания службы незачем (правило AB «сбой прежние числа не
  // стирает»).
  if (!res.ok) return { verdict: "unclear", issues: [], failed: res.reason };
  const text = firstText(res.data);
  if (!text) return { verdict: "unclear", issues: [], failed: "unreadable" };
  const parsed = parseVerify(text);
  return { ...parsed, failed: null };
}
