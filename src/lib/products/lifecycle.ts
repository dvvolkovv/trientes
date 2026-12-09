/**
 * Жизненный цикл паспорта и отзыв партии — чистые правила, без Prisma. Спека
 * `docs/superpowers/specs/2026-12-06-wpp-lifecycle-recall-design.md`, ТЗ WPP 12.3.
 *
 * Главное решение слайса: **опасность и окончание выпуска — не одно и то же**. Снятие с
 * производства предложений продавцов не гасит (торговать остатками законно), замена новой
 * моделью тоже (старая страница обязана жить — по ней есть чеки и отзывы), и гасит
 * торговлю ровно одно — живой отзыв партии, потому что он единственный про опасность.
 */

/** Вид отзыва: «снять» разрешает продавцу вернуть своё после проверки партий, «блокировать» — нет. */
export const RECALL_MODES = ["WITHDRAW", "BLOCK"] as const;
export type RecallMode = (typeof RECALL_MODES)[number];

/** Область: все выпуски или перечисленные партии и серии. */
export const RECALL_SCOPES = ["ALL", "BATCHES"] as const;
export type RecallScope = (typeof RECALL_SCOPES)[number];

export function isRecallMode(v: unknown): v is RecallMode {
  return typeof v === "string" && (RECALL_MODES as readonly string[]).includes(v);
}

export function isRecallScope(v: unknown): v is RecallScope {
  return typeof v === "string" && (RECALL_SCOPES as readonly string[]).includes(v);
}

/** Причина отказа — те же пороги, что у причины отказа по делу и причины снятия (≥3 знака). */
export const REASON_MIN = 3;
export const REASON_MAX = 2000;
export const BATCHES_MAX = 500;
export const NOTE_MAX = 500;

/** Кодов партий в одном отзыве. Сторож, а не норма: перечисляют руками. */
export const MAX_RECALL_CODES = 100;

export type RecallInput = {
  mode: string;
  scope: string;
  batches: string | null;
  reason: string;
  instruction: string;
};

export type RecallValue = {
  mode: RecallMode;
  scope: RecallScope;
  /**
   * Коды отозванных партий — **источник** сопоставления (слайс EZ). Пусто при `scope = ALL`.
   */
  codes: string[];
  /**
   * Та же строка для печати покупателю — **производная** от кодов, а не второе поле ввода:
   * у факта один автор (прецеденты `lotKey` EY и выводимого адреса BM).
   */
  batches: string | null;
  reason: string;
  instruction: string;
};

/**
 * Разбор перечня партий, набранного человеком: запятые, точки с запятой и переносы строк.
 * Повторы снимаются **без учёта регистра** — тем же правилом, которым `ensureLot` узнаёт
 * партию при приёмке (EY): «L-11» и «l-11» это одна партия, а не две.
 */
export function parseBatchCodes(raw: string | null | undefined): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of (raw ?? "").split(/[,;\n\r]+/)) {
    const code = part.trim().replace(/\s+/g, " ");
    if (!code) continue;
    const key = code.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(code.slice(0, 40));
    if (out.length >= MAX_RECALL_CODES) break;
  }
  return out;
}

/** Попадает ли код партии продавца в перечень отозванных. Сравнение без учёта регистра. */
export function lotCodeRecalled(code: string | null | undefined, codes: readonly string[]): boolean {
  if (!code) return false;
  const key = code.trim().toLowerCase();
  return codes.some((c) => c.trim().toLowerCase() === key);
}

export type RecallParse =
  | { ok: true; value: RecallValue }
  | { ok: false; reason: "mode_invalid" | "scope_invalid" | "batches_required" | "reason_required" | "instruction_required" };

/**
 * Разбор объявления отзыва. Партии при `scope = BATCHES` обязательны: «отзываем некоторые
 * партии» без их перечисления не говорит покупателю ничего, а сверять он будет по упаковке.
 * Инструкция обязательна всегда — ТЗ требует её дословно («уведомление с инструкцией»), и
 * отзыв без неё оставляет человека с опасной вещью и без ответа, что с ней делать.
 */
export function parseRecall(input: RecallInput): RecallParse {
  if (!isRecallMode(input.mode)) return { ok: false, reason: "mode_invalid" };
  if (!isRecallScope(input.scope)) return { ok: false, reason: "scope_invalid" };
  const codes = input.scope === "BATCHES" ? parseBatchCodes(input.batches) : [];
  if (input.scope === "BATCHES" && codes.length === 0) return { ok: false, reason: "batches_required" };
  const reason = input.reason.trim();
  if (reason.length < REASON_MIN) return { ok: false, reason: "reason_required" };
  const instruction = input.instruction.trim();
  if (instruction.length < REASON_MIN) return { ok: false, reason: "instruction_required" };
  return {
    ok: true,
    value: {
      mode: input.mode,
      scope: input.scope,
      codes,
      // При «всех выпусках» строка партий не хранится: она противоречила бы области.
      batches: codes.length > 0 ? codes.join(", ").slice(0, BATCHES_MAX) : null,
      reason: reason.slice(0, REASON_MAX),
      instruction: instruction.slice(0, REASON_MAX),
    },
  };
}

/**
 * Состояние паспорта одной строкой (ТЗ 12.3: активен, снят с производства, заменён новой
 * моделью, заблокирован). Порядок проверок — порядок тяжести: блокировка платформы старше
 * отзыва производителя (страницы снаружи нет вовсе), отзыв старше окончания выпуска
 * (опасность важнее сведения о производстве), замена старше простого снятия (у неё есть
 * адрес, куда идти).
 */
export type LifecycleState = "ACTIVE" | "RECALLED" | "DISCONTINUED" | "REPLACED" | "BLOCKED";

export function productLifecycle(product: {
  suspendedAt: Date | null;
  recallActiveAt: Date | null;
  discontinuedAt: Date | null;
  replacedByProductId: string | null;
}): LifecycleState {
  if (product.suspendedAt) return "BLOCKED";
  if (product.recallActiveAt) return "RECALLED";
  if (product.replacedByProductId) return "REPLACED";
  if (product.discontinuedAt) return "DISCONTINUED";
  return "ACTIVE";
}

/**
 * Предложение держит отзыв. Отдельная функция рядом с `offerVisible`, а не пятый аргумент
 * в неё: причина гашения у них разная, и на экране продавца надо сказать **почему** его
 * цена исчезла с витрины — «продавец поставил паузу» и «производитель отозвал партию»
 * требуют разных слов (правило BG: кнопка не гаснет молча).
 */
export function offerHeldByRecall(offer: { recallHoldAt: Date | null }): boolean {
  return offer.recallHoldAt !== null;
}

/**
 * Может ли продавец снять hold своей подписью. Только при «снять с продажи» и только пока
 * отзыв жив: при «заблокировать» кнопки нет вовсе, а у снятого отзыва снимать нечего.
 */
export function canSellerClearHold(recall: { mode: RecallMode; liftedAt: Date | null } | null): boolean {
  if (!recall) return false;
  if (recall.liftedAt) return false;
  return recall.mode === "WITHDRAW";
}

/**
 * Кто вправе объявлять отзыв и менять состояние. Только **хозяин** паспорта (производитель,
 * прошедший заявку BB) или модератор платформы. Бесхозный паспорт правит любое залистованное
 * предприятие (решение BB), и дать любому из них погасить предложения всех остальных значит
 * вручить оружие против конкурента — поэтому у бесхозного объявляет платформа.
 */
export function lifecycleActor(
  product: { ownerCompanyId: string | null },
  viewer: { companyIdsWithProductEdit: readonly string[]; isProductModerator: boolean },
): "OWNER" | "MODERATOR" | null {
  if (product.ownerCompanyId && viewer.companyIdsWithProductEdit.includes(product.ownerCompanyId)) return "OWNER";
  if (viewer.isProductModerator) return "MODERATOR";
  return null;
}

/**
 * Замена новой моделью: на себя нельзя, цепочки запрещены (правило BB о слияниях), и новая
 * обязана быть опубликована — ссылка на черновик вела бы в 404 у всех, кроме его команды.
 */
export type ReplacementCheck = { ok: true } | { ok: false; reason: "replace_self" | "replace_chain" | "replace_draft" };

export function checkReplacement(
  product: { id: string },
  next: { id: string; publishedAt: Date | null; replacedByProductId: string | null; mergedIntoId: string | null } | null,
): ReplacementCheck {
  if (!next) return { ok: false, reason: "replace_draft" };
  if (next.id === product.id) return { ok: false, reason: "replace_self" };
  if (!next.publishedAt) return { ok: false, reason: "replace_draft" };
  if (next.replacedByProductId || next.mergedIntoId) return { ok: false, reason: "replace_chain" };
  return { ok: true };
}

/**
 * Можно ли объявить отзыв. Живой отзыв у паспорта один: второй означал бы две причины,
 * две инструкции и два вида при одном hold — покупатель не понял бы, какая из них про
 * его вещь. Правило чистое, потому что экран без серверной проверки не защита (дыра BA):
 * формы при живом отзыве нет, но действие вызывается прямым запросом.
 */
export function canDeclareRecall(product: { recallActiveAt: Date | null }): boolean {
  return product.recallActiveAt === null;
}

/** Потолок оповещения покупателей за одно объявление: больше — назовём числом, а не умолчим. */
export const MAX_BUYER_NOTICES = 500;

/**
 * Что гасить у одного продавца (слайс EZ). **Адресно гасим, когда знаем; не знаем — гасим
 * целиком:**
 *
 * - `ALL` — отозваны все выпуски, значит весь hold предложения (поведение DV);
 * - продавец партий не ведёт — мы не знаем, какая партия у него на полке, и оставить
 *   торговлю значило бы **утверждать**, что она другая;
 * - есть остаток без партии с количеством > 0 — то же основание (наследие до включения
 *   учёта всё равно лежит на полке);
 * - иначе — гасим только совпавшие партии, предложение живо.
 *
 * Правило чистое, потому что его читают и дверь отзыва, и приёмка партии, и экран
 * продавца: вторая копия разошлась бы с первой (урок BX о двух сборках одной витрины).
 */
export type SellerRecallHold = "offer" | "lots";

export function sellerRecallHold(
  scope: RecallScope,
  offer: { lotTracking: boolean },
  rows: readonly { lotId: string | null; qty: number }[],
): SellerRecallHold {
  if (scope === "ALL") return "offer";
  if (!offer.lotTracking) return "offer";
  if (rows.some((r) => !r.lotId && r.qty > 0)) return "offer";
  return "lots";
}
