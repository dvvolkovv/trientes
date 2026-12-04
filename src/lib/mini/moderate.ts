/**
 * ИИ-модерация мини-паспорта (ТЗ WPP 20.3), слайс DN.
 *
 * Дверь объявлений открыта любому вошедшему, и это первая такая дверь в проекте, где
 * наружу уходит и текст, и фотография. Поэтому на публикации спрашивается открытая
 * проверка OpenAI (`omni-moderation-latest`, бесплатная, принимает и текст, и ссылку на
 * фото), и у неё ровно три исхода:
 *
 * - `flagged` — публикация отвергается вслух;
 * - `clean` — публикуется;
 * - `unchecked` — служба молчит или ключа нет: публикуется и зовёт модератора.
 *   Запирать дверь из-за чужой службы нельзя (правило капчи AR: «Redis лёг — дверь не
 *   запираем»).
 *
 * Своего списка запрещённых слов не заводим: «детское пюре» попало бы в «лекарства», а
 * ложный отказ хуже пропущенного объявления. Остальное ловит жалоба и надзор модератора.
 *
 * **Кадры проверяются по одному, и это не наш выбор:** живой прогон DN получил
 * `too_many_images` — служба принимает ровно одну картинку за запрос. Поэтому запросов
 * столько, сколько кадров (текст идёт с первым), а вердикты сводятся: помечен хотя бы
 * один — отказ; сорвался хотя бы один и ни один не помечен — «не проверено», потому что
 * непроверенная часть и есть непроверенное объявление.
 */

const API = "https://api.openai.com/v1/moderations";
const MODEL = process.env.MINI_MODERATION_MODEL ?? "omni-moderation-latest";
const TIMEOUT_MS = 15_000;

export type ModerationVerdict = "clean" | "flagged" | "unchecked";

export type ModerationOutcome = {
  verdict: ModerationVerdict;
  /** Какие категории помечены — короткой строкой для журнала и для звонка модератору. */
  note: string | null;
};

type ModerationResponse = {
  results?: { flagged?: boolean; categories?: Record<string, boolean> }[];
};

/** Разбор ответа: пустой список результатов ответом не считается (приём BO). */
export function readModerationPayload(data: unknown): ModerationOutcome {
  const body = (data ?? {}) as ModerationResponse;
  const results = Array.isArray(body.results) ? body.results : [];
  if (results.length === 0) return { verdict: "unchecked", note: null };
  const hit: string[] = [];
  let flagged = false;
  for (const r of results) {
    if (r?.flagged === true) flagged = true;
    for (const [key, value] of Object.entries(r?.categories ?? {})) {
      if (value === true && !hit.includes(key)) hit.push(key);
    }
  }
  if (!flagged) return { verdict: "clean", note: null };
  return { verdict: "flagged", note: hit.slice(0, 6).join(", ") || "flagged" };
}

/** Сколько кадров судим: пятый — это уже пятый бесплатный запрос, и больше их не бывает. */
const PHOTOS_MAX = 5;

type OnePart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

async function askOnce(
  key: string,
  parts: OnePart[],
  call: typeof fetch,
): Promise<ModerationOutcome> {
  try {
    const res = await call(API, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: MODEL, input: parts }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return { verdict: "unchecked", note: `http ${res.status}` };
    return readModerationPayload(await res.json());
  } catch {
    return { verdict: "unchecked", note: "upstream" };
  }
}

export async function moderateMini(input: {
  text: string;
  photoUrls?: string[];
  fetchImpl?: typeof fetch;
}): Promise<ModerationOutcome> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return { verdict: "unchecked", note: "not_configured" };

  const text = input.text.trim();
  const photos = (input.photoUrls ?? []).slice(0, PHOTOS_MAX);
  if (!text && photos.length === 0) return { verdict: "clean", note: null };

  // Один запрос — один кадр (служба не принимает больше). Текст идёт с первым кадром, а
  // без кадров — сам по себе.
  const requests: OnePart[][] = [];
  if (photos.length === 0) {
    requests.push([{ type: "text", text }]);
  } else {
    photos.forEach((url, i) => {
      const parts: OnePart[] = [];
      if (i === 0 && text) parts.push({ type: "text", text });
      parts.push({ type: "image_url", image_url: { url } });
      requests.push(parts);
    });
  }

  const call = input.fetchImpl ?? fetch;
  const outcomes = await Promise.all(requests.map((parts) => askOnce(key, parts, call)));
  return mergeOutcomes(outcomes);
}

/**
 * Сведение вердиктов. Помеченное старше непроверенного: одна явная гадость делает
 * объявление негодным, сколько бы кадров ни прошли чисто. Непроверенное старше чистого:
 * «половину посмотрели» — это не «посмотрели».
 */
export function mergeOutcomes(list: ModerationOutcome[]): ModerationOutcome {
  if (list.length === 0) return { verdict: "unchecked", note: null };
  const flagged = list.filter((o) => o.verdict === "flagged");
  if (flagged.length > 0) {
    const notes = flagged.map((o) => o.note).filter((n): n is string => !!n);
    return { verdict: "flagged", note: notes.join("; ").slice(0, 200) || "flagged" };
  }
  const unchecked = list.find((o) => o.verdict === "unchecked");
  if (unchecked) return { verdict: "unchecked", note: unchecked.note };
  return { verdict: "clean", note: null };
}
