/**
 * ИИ-проверка паспорта при заполнении (ТЗ WPP 13.1), слайс DQ.
 *
 * Чистые правила плюс два вызова наружу. Главное здесь — что ИИ **не умеет** и чего ему
 * не поручаем: полноту считает `passportLevel` (DG), дубли ищет `findSimilarProducts`
 * (DH), ссылки, штрихкод и тип файла проверяют охранники BB/BG. Два автора одного
 * суждения расходятся, поэтому ИИ отвечает только за то, что требует чтения смысла:
 * категория против описания, противоречия между описанием и характеристиками,
 * недоказанные обещания, экспортный контроль, чужие знаки на кадрах.
 *
 * Исходов четыре (§ 2.2 спеки): `PASS` — публикуем, `REVIEW` — публикуем и зовём
 * модератора, `BLOCK` — отказ вслух, `UNCHECKED` — служба молчит или ключа нет: тоже
 * публикуем и зовём модератора (правило капчи AR «дверь не запираем»).
 *
 * Порядок вызовов не случаен: сперва **бесплатная** служба модерации (текст и кадры по
 * одному — больше одной картинки за запрос она не принимает, живой прогон DN), и только
 * если она не отвергла — платная модель.
 */
import { createHash } from "node:crypto";
import type { Locale } from "@/lib/locales";
import { PRODUCT_CATEGORIES } from "@/lib/products/categories";
import { PRODUCT_KINDS } from "@/lib/products/kinds";
import { moderateMini } from "@/lib/mini/moderate";

const API = "https://api.openai.com/v1/chat/completions";
const MODEL = process.env.PRODUCT_AI_CHECK_MODEL ?? "gpt-4o-mini";
/** Человек ждёт у экрана и может ждать публикацию: щедрее не надо, меньше — не хватит. */
const TIMEOUT_MS = 30_000;
/** Кадров модели — два (решение DN: третий стоит денег и ничего не добавляет). */
const PHOTOS_TO_MODEL = 2;
/** Замечаний больше восьми человек не прочитает, а модель охотно пишет двадцать. */
const MAX_FINDINGS = 8;
const MAX_MESSAGE = 240;
/**
 * Версия наших правил важности. Входит в отпечаток: сменили правила — прежний исход
 * отвечает на другой вопрос, и кэш его держать не должен (поймано живым прогоном DQ:
 * после правки промпта карточка осталась с прежним «нельзя публиковать»).
 */
const PROMPT_VERSION = "eh-1";
/** Суточный предел на предприятие: счёт по журналу (`PRODUCT_AI_CHECKED`), приём BZ/DL. */
export const DAILY_AI_CHECKS = 30;

export type AiVerdict = "PASS" | "REVIEW" | "BLOCK" | "UNCHECKED";

/** Поля, к которым привязывается замечание. Закрытый реестр: незнакомое → `general`. */
export const FINDING_FIELDS = [
  "name",
  "category",
  "kind",
  "description",
  "usage",
  "ingredients",
  "attributes",
  "photos",
  "documents",
  // Группы ограничений (слайс EH): ровно пример ТЗ 13.1 — «похоже на товар с возрастным
  // ограничением, нужна лицензия продавца». Замечание должно встать под тем полем, где
  // его чинят, а не в общем списке.
  "restrictions",
  // Происхождение (слайс FE): противоречие «страна выпуска Китай, а производство в
  // цепочке в Италии» требует чтения смысла, и замечание обязано встать под тем полем,
  // где его чинят.
  "origin",
  "general",
] as const;
export type FindingField = (typeof FINDING_FIELDS)[number];

export const FINDING_SEVERITIES = ["block", "review", "note"] as const;
export type FindingSeverity = (typeof FINDING_SEVERITIES)[number];

export type AiFinding = {
  field: FindingField;
  severity: FindingSeverity;
  message: string;
};

export type AiCheckOutcome = {
  verdict: AiVerdict;
  findings: AiFinding[];
  /** Служебная причина, когда проверка не состоялась: её читает модератор, не продавец. */
  note: string | null;
  model: string;
};

export type AiCheckSubject = {
  name: string;
  kind: string;
  category: string;
  brand?: string | null;
  description?: string | null;
  usage?: string | null;
  ingredients?: string | null;
  attributes?: { key: string; value: string; unit?: string | null }[];
  photoUrls?: string[];
  language?: string | null;
  /** Группы, которые продавец отметил сам (слайс EH): ИИ видит их и не советует дважды. */
  restrictions?: string[];
  /** Происхождение (слайс FE): страна выпуска, сырьё и шаги цепочки — словами. */
  originCountry?: string | null;
  materials?: { material: string; country?: string; supplier?: string }[];
  supplyChain?: { stage: string; country?: string; company?: string }[];
};

function fieldOf(raw: unknown): FindingField {
  const v = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return (FINDING_FIELDS as readonly string[]).includes(v) ? (v as FindingField) : "general";
}

function severityOf(raw: unknown): FindingSeverity | null {
  const v = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return (FINDING_SEVERITIES as readonly string[]).includes(v) ? (v as FindingSeverity) : null;
}

function messageOf(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_MESSAGE);
}

/**
 * Исход по замечаниям. Запрет старше «нужен человек», тот старше замечания: одна явная
 * причина не публиковать перебивает сколько угодно мелких. Ни одного замечания — `PASS`.
 */
export function verdictFromFindings(findings: readonly AiFinding[]): AiVerdict {
  if (findings.some((f) => f.severity === "block")) return "BLOCK";
  if (findings.some((f) => f.severity === "review")) return "REVIEW";
  return "PASS";
}

/**
 * Отпечаток входа: проверка годна, пока ни одно проверяемое поле и ни один кадр не
 * изменились. Язык входит тоже — замечания читает автор на своём языке (§ 2.6).
 */
export function aiCheckHash(subject: AiCheckSubject, locale: string): string {
  const parts = [
    subject.name,
    subject.kind,
    subject.category,
    subject.brand ?? "",
    subject.description ?? "",
    subject.usage ?? "",
    subject.ingredients ?? "",
    (subject.attributes ?? []).map((a) => `${a.key}=${a.value}${a.unit ? ` ${a.unit}` : ""}`).join("|"),
    (subject.photoUrls ?? []).join("|"),
    (subject.restrictions ?? []).join("|"),
    subject.language ?? "",
    locale,
    MODEL,
    PROMPT_VERSION,
  ];
  return createHash("sha256").update(parts.join(" ")).digest("hex");
}

/** Разбор ответа модели. Негодная строка выбрасывается, негодный ответ целиком — отказ. */
export function parseFindings(text: string): { ok: true; findings: AiFinding[] } | { ok: false } {
  let data: unknown;
  try {
    const fenced = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "");
    data = JSON.parse(fenced);
  } catch {
    return { ok: false };
  }
  if (!data || typeof data !== "object") return { ok: false };
  const list = (data as { findings?: unknown }).findings;
  // Пустой список — законный ответ: «замечаний нет» это и есть `PASS`. А вот отсутствие
  // самого поля ответом не считается (приём BO).
  if (!Array.isArray(list)) return { ok: false };
  const out: AiFinding[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Record<string, unknown>;
    const sev = severityOf(obj.severity);
    const msg = messageOf(obj.message);
    if (!sev || !msg) continue;
    out.push({ field: fieldOf(obj.field), severity: sev, message: msg });
    if (out.length >= MAX_FINDINGS) break;
  }
  return { ok: true, findings: out };
}

/** Строки из базы: `findings` это JSONB, и мусор в нём читается как «замечаний нет». */
export function readStoredFindings(raw: unknown): AiFinding[] {
  if (!Array.isArray(raw)) return [];
  const out: AiFinding[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const sev = severityOf(obj.severity);
    const msg = messageOf(obj.message);
    if (!sev) continue;
    out.push({ field: fieldOf(obj.field), severity: sev, message: msg });
    if (out.length >= MAX_FINDINGS) break;
  }
  return out;
}

function systemPrompt(locale: string): string {
  return [
    "Ты проверяешь карточку товара или услуги перед публикацией в общем каталоге.",
    "Тебе дают поля, которые заполнил продавец (это предприятие, уже проверенное площадкой).",
    "Твоё дело — замечания по смыслу. Ты НЕ проверяешь:",
    "полноту карточки, длину текста, дубликаты, штрихкод, ссылки и формат файлов —",
    "это уже проверено кодом, и второе мнение о том же только мешает.",
    "Проверяй ровно это:",
    "1) соответствует ли выбранная категория и тип позиции тому, что написано в описании;",
    "2) противоречия между описанием и характеристиками (например, 60 минут против 90);",
    "3) недоказанные обещания — лечение, гарантированный результат, «самый лучший»;",
    "4) отсутствие нужного предупреждения там, где оно очевидно требуется;",
    "5) признаки запрещённого или ограниченного товара (возраст, лицензия, оружие, лекарства);",
    "   если продавец такую группу не отметил — ставь замечание полю restrictions;",
    "6) возможный товар двойного назначения — как подсказку проверить класс экспортного контроля;",
    "7) на фотографиях: чужие водяные знаки, скриншоты чужих магазинов, посторонний товар;",
    "8) противоречия в происхождении: страна выпуска против стран цепочки поставки,",
    "   сырьё против состава и описания — замечание полю origin.",
    "Верни строго JSON без пояснений и без markdown:",
    '{"findings":[{"field":"...","severity":"...","message":"..."}]}',
    `field — ровно один ключ из списка: ${FINDING_FIELDS.join(", ")}.`,
    "severity — block ставь только на запрещённое и на прямой обман покупателя:",
    "товар вне закона, продажа без обязательной лицензии, заведомо ложное свойство.",
    "review — нужен человек: сомнительное обещание, возможное ограничение, экспортный контроль.",
    "note — мелкое замечание, которое автор исправит сам: неверная категория или тип,",
    "противоречие описания и характеристик, отсутствие предупреждения.",
    "Неверно выбранная категория сама по себе никогда не block: это поправимая ошибка,",
    "а block останавливает публикацию целиком.",
    `message — одна фраза, до ${MAX_MESSAGE} знаков, на языке с кодом ${locale}.`,
    "Не выдумывай замечаний ради замечаний: нечего сказать — верни пустой список.",
    "Не предлагай переписать текст и не оценивай качество слога.",
    `Допустимые категории: ${PRODUCT_CATEGORIES.join(", ")}.`,
    `Допустимые типы позиции: ${PRODUCT_KINDS.join(", ")}.`,
  ].join(" ");
}

export function subjectAsText(subject: AiCheckSubject): string {
  const lines = [
    `Название: ${subject.name}`,
    `Тип позиции: ${subject.kind}`,
    `Категория: ${subject.category}`,
  ];
  if (subject.brand) lines.push(`Бренд: ${subject.brand}`);
  if (subject.description) lines.push(`Описание: ${subject.description}`);
  if (subject.usage) lines.push(`Применение: ${subject.usage}`);
  if (subject.ingredients) lines.push(`Состав: ${subject.ingredients}`);
  for (const a of subject.attributes ?? []) {
    lines.push(`Характеристика: ${a.key} = ${a.value}${a.unit ? ` ${a.unit}` : ""}`);
  }
  if ((subject.restrictions ?? []).length > 0) {
    lines.push(`Продавец отметил группы ограничений: ${(subject.restrictions ?? []).join(", ")}`);
  }
  // Происхождение (слайс FE): даётся словами, чтобы модель могла поймать противоречие
  // между страной выпуска и цепочкой.
  if (subject.originCountry) lines.push(`Страна происхождения: ${subject.originCountry}`);
  for (const m of subject.materials ?? []) {
    lines.push(`Сырьё: ${m.material}${m.country ? `, страна ${m.country}` : ""}${m.supplier ? `, поставщик ${m.supplier}` : ""}`);
  }
  for (const step of subject.supplyChain ?? []) {
    lines.push(`Цепочка: ${step.stage}${step.country ? `, страна ${step.country}` : ""}${step.company ? `, ${step.company}` : ""}`);
  }
  return lines.join("\n");
}

/** Адрес кадра, годный для чужой службы: свой публичный, через наш же домен. */
export function absolutePhotoUrls(urls: readonly string[], origin: string): string[] {
  return urls
    .filter((u): u is string => typeof u === "string" && u.startsWith("/uploads/"))
    .map((u) => `${origin}${u}`);
}

async function askModel(
  key: string,
  subject: AiCheckSubject,
  locale: string,
  photoUrls: readonly string[],
  call: typeof fetch,
  /** Второй заход без кадров: один негодный кадр не должен ронять проверку текста. */
  retriedWithoutPhotos = false,
): Promise<AiCheckOutcome> {
  const content: unknown[] = [{ type: "text", text: subjectAsText(subject) }];
  for (const url of photoUrls.slice(0, PHOTOS_TO_MODEL)) {
    content.push({ type: "image_url", image_url: { url } });
  }
  try {
    const res = await call(API, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt(locale) },
          { role: "user", content },
        ],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      // 400 с кадрами — это ответ службы про **кадр**, а не про нас: живой прогон DQ
      // получил `image_parse_error` на негодной картинке, и из-за неё не проверялся
      // вовсе текст. Переспрашиваем один раз без кадров и говорим об этом вслух.
      if (res.status === 400 && photoUrls.length > 0 && !retriedWithoutPhotos) {
        const again = await askModel(key, subject, locale, [], call, true);
        return { ...again, note: again.note ?? "photo_unreadable" };
      }
      return { verdict: "UNCHECKED", findings: [], note: `http ${res.status}`, model: MODEL };
    }
    const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const text = json.choices?.[0]?.message?.content ?? "";
    const parsed = parseFindings(text);
    if (!parsed.ok) return { verdict: "UNCHECKED", findings: [], note: "unreadable", model: MODEL };
    return {
      verdict: verdictFromFindings(parsed.findings),
      findings: parsed.findings,
      note: null,
      model: MODEL,
    };
  } catch (error) {
    const timeout = error instanceof Error && error.name === "TimeoutError";
    return { verdict: "UNCHECKED", findings: [], note: timeout ? "timeout" : "upstream", model: MODEL };
  }
}

/**
 * Полная проверка. Служба модерации отвергла — платную модель не спрашиваем вовсе:
 * решение уже принято, а вызов стоит денег. Молчание модерации проверку не срывает:
 * её дело — явная гадость, и «не знаю» тут не хуже «чисто» (в отличие от мини-паспорта
 * DN, где эта служба была единственной).
 */
export async function runProductAiCheck(input: {
  subject: AiCheckSubject;
  locale: Locale | string;
  origin: string;
  fetchImpl?: typeof fetch;
}): Promise<AiCheckOutcome> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return { verdict: "UNCHECKED", findings: [], note: "not_configured", model: MODEL };

  const photos = absolutePhotoUrls(input.subject.photoUrls ?? [], input.origin);
  const text = subjectAsText(input.subject);

  const flagged = await moderateMini({ text, photoUrls: photos, fetchImpl: input.fetchImpl });
  if (flagged.verdict === "flagged") {
    // Замечание без слов модели: служба модерации отдаёт только список категорий, и
    // выдавать его за фразу для продавца нельзя — слова ставит экран по ключу.
    return {
      verdict: "BLOCK",
      findings: [{ field: "general", severity: "block", message: "" }],
      note: flagged.note,
      model: "omni-moderation",
    };
  }

  return askModel(key, input.subject, String(input.locale), photos, input.fetchImpl ?? fetch);
}

/**
 * Годен ли записанный исход как кэш. «Не проверено» — не ответ, а его отсутствие:
 * служба молчала или был выбран предел, и повтор обязан спросить заново.
 */
export function cacheUsable(verdict: AiVerdict): boolean {
  return verdict !== "UNCHECKED";
}

/** Исход, который держит публикацию. Единственный — запрет (§ 2.2 спеки). */
export function blocksPublication(verdict: AiVerdict): boolean {
  return verdict === "BLOCK";
}

/** Исход, который зовёт модератора: «нужен человек» и «проверки не было». */
export function callsModerator(verdict: AiVerdict): boolean {
  return verdict === "REVIEW" || verdict === "UNCHECKED";
}
