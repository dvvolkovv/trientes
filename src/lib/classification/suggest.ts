/**
 * Помощник сопоставления ветки с GS1 GPC и UNSPSC (слайс JW). Модель **предлагает**,
 * владелец справочника **подтверждает**: предложенный код подставляется в форму, а
 * пишется только обычным сохранением ветки (`updateRubric` — та же проверка формы и тот
 * же аудит). До нажатия «Сохранить» ничего не записано и наружу не уходит.
 *
 * Своей сверки с реестрами GS1 и UNSPSC у нас нет (их нет в открытом виде одним файлом,
 * разборы BV и DR) — поэтому рядом с кандидатами стоят ссылки на официальные поисковики,
 * и экран говорит словами, что код модели надо проверить глазом.
 */
import type { RubricBranch } from "@/lib/rubrics/tree";

const API = "https://api.openai.com/v1/chat/completions";
// gpt-4o-mini уверенно выдумывал коды (живая проверка 30.12: GPC 10000000 «Food»),
// gpt-5.1 отвечает в формате названий самих стандартов. Проверка глазом всё равно обязательна.
const MODEL = process.env.CLASS_CODE_SUGGEST_MODEL ?? "gpt-5.1";
const TIMEOUT_MS = 20_000;
const MAX_CANDIDATES = 3;
const MAX_TITLE = 120;

export type CodeCandidate = { code: string; title: string };
export type CodeSuggestion = { gpc: CodeCandidate[]; unspsc: CodeCandidate[] };
export type SuggestOutcome =
  | ({ ok: true } & CodeSuggestion)
  | { ok: false; reason: "not_configured" | "path_required" | "upstream" | "unreadable" };

/** Официальные поисковики, где код проверяют глазом. */
export const GPC_BROWSER = "https://gpc-browser.gs1.org/";
export const UNSPSC_BROWSER = "https://www.ungm.org/Public/UNSPSC";

function candidates(raw: unknown): CodeCandidate[] {
  if (!Array.isArray(raw)) return [];
  const out: CodeCandidate[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const code = String((item as { code?: unknown }).code ?? "").replace(/[\s.\-]/g, "");
    const title = String((item as { title?: unknown }).title ?? "").trim().slice(0, MAX_TITLE);
    // Та же форма, что принимает поле ветки (`parseClassCode`, JU): восемь цифр и не нули.
    if (!/^\d{8}$/.test(code) || /^0{8}$/.test(code) || seen.has(code)) continue;
    seen.add(code);
    out.push({ code, title });
    if (out.length >= MAX_CANDIDATES) break;
  }
  return out;
}

/**
 * Ответ модели → кандидаты. Негодный код выбрасывается, а не чинится: «почти восемь
 * цифр» — это уже не код. У услуг GPC не бывает (JU), и модельный ответ это не меняет.
 */
export function parseSuggestion(raw: string, branch: RubricBranch): CodeSuggestion | null {
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object") return null;
  const o = obj as { gpc?: unknown; unspsc?: unknown };
  return { gpc: branch === "GOODS" ? candidates(o.gpc) : [], unspsc: candidates(o.unspsc) };
}

function prompt(branch: RubricBranch): string {
  return [
    "You map a node of a product/service category tree to international classification codes.",
    branch === "GOODS"
      ? "Return GS1 GPC codes (8 digits; prefer the brick, else class, family or segment) and UNSPSC codes (8 digits; prefer the commodity, else class, family or segment)."
      : "This is a service: return only UNSPSC codes (8 digits; prefer the commodity, else class, family or segment). GS1 GPC does not cover services — return an empty gpc list.",
    "Give the official English title of each code exactly as the standard names it.",
    `At most ${MAX_CANDIDATES} per standard, best first. If you are not sure a code exists, leave it out: an empty list is a valid answer, an invented code is not.`,
    'Answer only JSON: {"gpc":[{"code":"10000000","title":"..."}],"unspsc":[{"code":"50000000","title":"..."}]}',
  ].join("\n");
}

export async function suggestClassCodes(
  input: { path: string; branch: RubricBranch },
  call: typeof fetch = fetch,
): Promise<SuggestOutcome> {
  const path = input.path.trim().slice(0, 300);
  if (!path) return { ok: false, reason: "path_required" };
  const key = process.env.OPENAI_API_KEY;
  if (!key) return { ok: false, reason: "not_configured" };
  try {
    const res = await call(API, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: prompt(input.branch) },
          { role: "user", content: `Category path: ${path}` },
        ],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false, reason: "upstream" };
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const parsed = parseSuggestion(body.choices?.[0]?.message?.content ?? "", input.branch);
    return parsed ? { ok: true, ...parsed } : { ok: false, reason: "unreadable" };
  } catch {
    return { ok: false, reason: "upstream" };
  }
}
