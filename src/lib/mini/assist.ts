/**
 * ИИ-помощник мини-паспорта (ТЗ WPP 20.1, шаг 2), слайс DN.
 *
 * Человек говорит пару фраз («домашние помидоры, без химии, около 5 кг») — модель
 * возвращает описание, категорию и единицу. **Автор объявления остаётся человеком:**
 * ответ падает в поля формы, где его правят и подтверждают, и публикует человек
 * (правило «у значения один автор»).
 *
 * Фото передаются **ссылками**: они уже публичны через nginx, и модель скачивает их
 * сама — восемь мегабайт base64 в запросе не нужны. Служба молчит или ключа нет —
 * помощника просто нет, а форма заполняется руками (правило BI: кнопка-обманка хуже
 * отказа).
 */

import { PRODUCT_CATEGORIES } from "@/lib/products/categories";
import { MINI_DESCRIPTION_MAX, MINI_TITLE_MAX, MINI_UNITS } from "@/lib/mini/rules";

const API = "https://api.openai.com/v1/chat/completions";
const MODEL = process.env.MINI_ASSIST_MODEL ?? "gpt-4o-mini";
/** Человек ждёт у телефона: щедрее не надо, а меньше — не хватит на фото. */
const TIMEOUT_MS = 25_000;
/** Больше двух фото модели не даём: третье стоит денег и ничего не добавляет. */
const PHOTOS_TO_MODEL = 2;

export type AssistFailure = "not_configured" | "empty" | "upstream" | "timeout" | "unreadable";

export type AssistDraft = {
  title: string;
  description: string;
  categoryKey: string;
  unit: string;
};

export type AssistResult = { ok: true; draft: AssistDraft } | { ok: false; reason: AssistFailure };

function clean(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, max);
}

function cleanProse(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/g, " ").trim().slice(0, max);
}

/**
 * Разбор ответа модели. Негодная категория или единица — это **не отказ целиком**:
 * описание человеку всё равно полезно, а выдуманный ключ он поправит плитками. Поэтому
 * непонятное значение просто не подставляется (пустая строка), и форма оставляет своё.
 */
export function parseAssistPayload(text: string): AssistResult {
  let data: unknown;
  try {
    const fenced = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "");
    data = JSON.parse(fenced);
  } catch {
    return { ok: false, reason: "unreadable" };
  }
  if (!data || typeof data !== "object") return { ok: false, reason: "unreadable" };
  const obj = data as Record<string, unknown>;
  const title = clean(obj.title, MINI_TITLE_MAX);
  const description = cleanProse(obj.description, MINI_DESCRIPTION_MAX);
  if (!title && !description) return { ok: false, reason: "unreadable" };
  const categoryKey = (PRODUCT_CATEGORIES as readonly string[]).includes(String(obj.category))
    ? String(obj.category)
    : "";
  const unit = (MINI_UNITS as readonly string[]).includes(String(obj.unit)) ? String(obj.unit) : "";
  return { ok: true, draft: { title, description, categoryKey, unit } };
}

const SYSTEM = [
  "Ты помогаешь частному человеку описать то, что он продаёт у себя во дворе или дома.",
  "Тебе дают его собственные слова (возможно надиктованные) и, бывает, фотографии.",
  "Слова человека главнее фотографий: фото лишь уточняет, что именно он имел в виду.",
  "Верни строго JSON без пояснений и без markdown:",
  '{"title": "...", "description": "...", "category": "...", "unit": "..."}',
  `title — короткое название, до ${MINI_TITLE_MAX} знаков, без рекламы и без цены.`,
  `description — 2–4 простые фразы на языке человека, до ${MINI_DESCRIPTION_MAX} знаков.`,
  "Не придумывай того, чего человек не сказал и чего не видно на фото:",
  "ни состава, ни сертификатов, ни происхождения, ни пользы для здоровья.",
  "Ссылок, адресов и телефонов в тексте быть не должно.",
  `category — ровно один ключ из списка: ${PRODUCT_CATEGORIES.join(", ")}.`,
  `unit — ровно один ключ из списка: ${MINI_UNITS.join(", ")}.`,
].join(" ");

export async function assistMiniDraft(input: {
  words: string;
  photoUrls?: string[];
  fetchImpl?: typeof fetch;
}): Promise<AssistResult> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return { ok: false, reason: "not_configured" };
  const words = input.words.trim();
  if (!words) return { ok: false, reason: "empty" };

  const content: unknown[] = [{ type: "text", text: words }];
  for (const url of (input.photoUrls ?? []).slice(0, PHOTOS_TO_MODEL)) {
    content.push({ type: "image_url", image_url: { url } });
  }

  const call = input.fetchImpl ?? fetch;
  try {
    const res = await call(API, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0.3,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content },
        ],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false, reason: "upstream" };
    const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const text = json.choices?.[0]?.message?.content ?? "";
    if (!text.trim()) return { ok: false, reason: "upstream" };
    return parseAssistPayload(text);
  } catch (error) {
    const timeout = error instanceof Error && error.name === "TimeoutError";
    return { ok: false, reason: timeout ? "timeout" : "upstream" };
  }
}
