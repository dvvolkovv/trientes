/**
 * Правила отзывов и вопросов — чистые, без Prisma. Спека
 * `docs/superpowers/specs/2026-12-04-wpp-reviews-questions-design.md`.
 *
 * Главное правило слайса живёт здесь одной функцией: **отзыв пишет только тот, у кого
 * есть подтверждённая покупка** (ТЗ WPP раздел 6). Это не формальность, а вся защита —
 * дверь открывается фактом в нашей же базе, поэтому отзывам не нужны ни капча, ни
 * модерация до публикации, ни ограничитель на адрес.
 */
import { MAX_STARS, MIN_STARS, isValidStars } from "@/lib/ratings";

/** Текст отзыва — тот же порог, что у приватного разговора с магазином (BQ). */
export const REVIEW_BODY_CHARS = 2000;
/**
 * Публичный вопрос короче приватного разговора: его читают все, и длинная простыня в
 * публичном блоке — это заваливание, а не вопрос.
 */
export const QUESTION_BODY_CHARS = 1000;
/** Ответ участника — как отзыв: ему случается объяснять состав и условия. */
export const ANSWER_BODY_CHARS = 2000;

/**
 * Вопросов в сутки на человека. Считается на того, кто пишет (приём `DAILY_MOVEMENTS`
 * BC и `CUSTOMER_DAILY_MESSAGES` BQ): потолок на паспорт наказывал бы честных за чужой
 * поток.
 */
export const QUESTION_DAILY_LIMIT = 10;

/** Фото в отзыве: четыре кадра — это впечатление, а не галерея продавца. */
export const REVIEW_PHOTOS_MAX = 4;
/** Тот же предел, что у фото паспорта (`MAX_PHOTO_BYTES` в правилах товара). */
export const REVIEW_PHOTO_BYTES = 8 * 1024 * 1024;

/** Причина жалобы и причина скрытия — общий порог причины во всём проекте. */
export const REASON_CHARS = 3;

export { MAX_STARS, MIN_STARS };

export type ReviewProofKey = "SALE" | "BOOKING" | "PASS";

type Ok = { ok: true };
type Bad<R extends string> = { ok: false; reason: R };

export type ReviewPostReason =
  | "not_purchased"
  | "stars_invalid"
  | "body_too_long"
  | "too_many_photos"
  | "already_replied"
  | "product_unavailable"
  | "instructor_not_rateable";

export type ReviewGate = {
  /** Чем подтверждена покупка; `null` — покупки нет, и отзыв не принимается вовсе. */
  proof: ReviewProofKey | null;
  /** Паспорт виден покупателю: черновик и снятый надзором отзывов не принимают. */
  productLive: boolean;
  /** У отзыва уже есть ответ продавца: правка меняет смысл сказанного под ней (BP). */
  replied: boolean;
  /**
   * Можно ли оценить преподавателя (слайс FJ, решение C1). `true` — только когда
   * покупка это **запись на занятие**, у слота назначен инструктор и имя названо двумя
   * согласиями DD. Оценивать безымянного нельзя: «преподаватель занятия» — должность, а
   * не человек, и такая оценка не должна появиться в чужой карточке.
   */
  instructorRateable?: boolean;
};

/**
 * Можно ли сохранить отзыв. Порядок проверок — порядок их силы: право старше формы
 * (тот же порядок, которым BG проверяет отключения перед квотой).
 *
 * `already_replied` — не запрет на отзыв, а запрет на **правку**: ответ продавца стоит
 * под конкретными словами, и переписать их после ответа значило бы переписать разговор.
 * Удалить свой отзыв автор вправе всегда (§ 2.4) — это его слова и его персональные
 * данные, и ТЗ (раздел 13) требует удаления по запросу.
 */
export function validateReview(
  input: {
    stars: unknown;
    body?: string | null;
    photoCount: number;
    editing: boolean;
    /** Оценка преподавателя: `null`/`undefined` — не оценивал, и это законно. */
    instructorStars?: unknown;
  },
  gate: ReviewGate,
): Ok | Bad<ReviewPostReason> {
  if (!gate.productLive) return { ok: false, reason: "product_unavailable" };
  if (gate.proof === null) return { ok: false, reason: "not_purchased" };
  if (input.editing && gate.replied) return { ok: false, reason: "already_replied" };
  if (!isValidStars(input.stars)) return { ok: false, reason: "stars_invalid" };
  if ((input.body ?? "").length > REVIEW_BODY_CHARS) return { ok: false, reason: "body_too_long" };
  if (input.photoCount > REVIEW_PHOTOS_MAX) return { ok: false, reason: "too_many_photos" };
  // Оценка преподавателя проверяется последней и двумя разными отказами: негодное число
  // — это форма, а оценка без права — это право. Путать их значило бы показать человеку
  // «проверьте оценку» там, где оценивать нечего (правило BG о погасшей без слов кнопке).
  if (input.instructorStars !== null && input.instructorStars !== undefined) {
    if (!gate.instructorRateable) return { ok: false, reason: "instructor_not_rateable" };
    if (!isValidStars(input.instructorStars)) return { ok: false, reason: "stars_invalid" };
  }
  return { ok: true };
}

export type QuestionPostReason = "body_required" | "body_too_long" | "daily_limit" | "product_unavailable";

/** Вопрос: вход проверяет действие, а здесь форма и суточный потолок. */
export function validateQuestion(
  body: string,
  ctx: { productLive: boolean; todayCount: number },
): Ok | Bad<QuestionPostReason> {
  if (!ctx.productLive) return { ok: false, reason: "product_unavailable" };
  const text = body.trim();
  if (!text) return { ok: false, reason: "body_required" };
  if (body.length > QUESTION_BODY_CHARS) return { ok: false, reason: "body_too_long" };
  if (ctx.todayCount >= QUESTION_DAILY_LIMIT) return { ok: false, reason: "daily_limit" };
  return { ok: true };
}

export type AnswerPostReason = "body_required" | "body_too_long" | "not_participant" | "company_inactive";

/**
 * Ответ участника. Отвечают продавцы позиции и хозяин паспорта — «все участники
 * паспорта» из ТЗ 23.1; предприятие, которое эту позицию не продаёт и паспортом не
 * владеет, участником не является, и его голос в публичном блоке был бы рекламой.
 */
export function validateAnswer(
  body: string,
  ctx: { participant: boolean; companyActive: boolean },
): Ok | Bad<AnswerPostReason> {
  if (!ctx.participant) return { ok: false, reason: "not_participant" };
  if (!ctx.companyActive) return { ok: false, reason: "company_inactive" };
  const text = body.trim();
  if (!text) return { ok: false, reason: "body_required" };
  if (body.length > ANSWER_BODY_CHARS) return { ok: false, reason: "body_too_long" };
  return { ok: true };
}

/** Причина жалобы или скрытия: написанная коротко — не причина (порог всего проекта). */
export function validateReason(reason: string | null | undefined): Ok | Bad<"reason_too_short"> {
  const text = (reason ?? "").trim();
  if (text.length < REASON_CHARS) return { ok: false, reason: "reason_too_short" };
  return { ok: true };
}

export type ReviewRow = {
  stars: number;
  hiddenAt: Date | null;
};

export type ReviewSummary = {
  /** Средняя до десятой доли; `null` — отзывов нет вовсе (не ноль: ноль — это оценка). */
  average: number | null;
  count: number;
  /** Сколько голосов у каждой звезды — для полоски распределения. */
  histogram: Record<number, number>;
};

/**
 * Средняя и распределение. Скрытый модератором отзыв в средней **не участвует**: его
 * слов на экране нет, и держать его голос значило бы считать то, чего человек не видит.
 * Округление до десятой — правило AX.
 */
export function summarizeReviews(rows: readonly ReviewRow[]): ReviewSummary {
  const visible = rows.filter((r) => !r.hiddenAt && isValidStars(r.stars));
  const histogram: Record<number, number> = {};
  for (let s = MIN_STARS; s <= MAX_STARS; s++) histogram[s] = 0;
  for (const row of visible) histogram[row.stars] = (histogram[row.stars] ?? 0) + 1;
  if (visible.length === 0) return { average: null, count: 0, histogram };
  const sum = visible.reduce((a, r) => a + r.stars, 0);
  return {
    average: Math.round((sum / visible.length) * 10) / 10,
    count: visible.length,
    histogram,
  };
}

/**
 * Средняя оценка преподавателя (слайс FJ). Считается тем же правилом, что средняя
 * занятия — `summarizeReviews`, — только по второй оси: скрытый модератором отзыв не
 * участвует (его слов на экране нет), оценка без второй оси не считается вовсе.
 *
 * Обезличенная строка (`instructorUserId = null` после удаления учётной записи
 * преподавателя — FG) сюда не попадает по построению: выборка идёт по человеку.
 */
export function summarizeInstructor(
  rows: readonly { instructorStars: number | null; hiddenAt: Date | null }[],
): ReviewSummary {
  return summarizeReviews(
    rows
      .filter((r) => r.instructorStars !== null)
      .map((r) => ({ stars: r.instructorStars as number, hiddenAt: r.hiddenAt })),
  );
}

/** Фото отзыва из JSONB: наш корень и ничего больше (приём `isOwnMedia` в BY). */
export function reviewPhotos(raw: unknown): { url: string }[] {
  if (!Array.isArray(raw)) return [];
  const out: { url: string }[] = [];
  for (const row of raw) {
    const r = (row ?? {}) as Record<string, unknown>;
    if (typeof r.url === "string" && r.url.startsWith("/uploads/products/")) out.push({ url: r.url });
  }
  return out.slice(0, REVIEW_PHOTOS_MAX);
}

/**
 * Может ли этот человек скрыть чужие слова. Скрывает **только** сотрудник платформы с
 * правом на очередь `products` — жалоба продавца отзыв не гасит (§ 2.6).
 */
export function canHideReview(viewer: { queueAccess: boolean }): boolean {
  return viewer.queueAccess === true;
}
