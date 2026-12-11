/**
 * Правила переписки «человек ↔ специалист» (слайс DB) — чистые, без Prisma.
 *
 * Нитка своя, а не покупательская: `CustomerThread` (BQ) связывает человека с
 * предприятием, здесь обе стороны — люди, и подменять одно другим значило бы,
 * что специалист читает чужие покупки. Пределы взяты оттуда **импортом смысла,
 * а не копией числа**: разговор тот же по природе, и расхождение в потолках
 * читалось бы как случайность.
 */

import {
  CUSTOMER_BODY_CHARS,
  CUSTOMER_DAILY_MESSAGES,
  CUSTOMER_UNANSWERED,
  CUSTOMER_PAGE,
  BLOCK_REASON_CHARS,
} from "@/lib/customer-messages/rules";

export const PRO_BODY_CHARS = CUSTOMER_BODY_CHARS;
export const PRO_DAILY_MESSAGES = CUSTOMER_DAILY_MESSAGES;
export const PRO_UNANSWERED = CUSTOMER_UNANSWERED;
export const PRO_PAGE = CUSTOMER_PAGE;
export const PRO_BLOCK_REASON_CHARS = BLOCK_REASON_CHARS;

export type ProSide = "SPECIALIST" | "CUSTOMER";

type Ok = { ok: true };
type Bad<R extends string> = { ok: false; reason: R };

export type ProPostReason =
  | "body_required"
  | "body_too_long"
  | "daily_limit"
  | "unanswered_limit"
  | "blocked"
  | "profile_off"
  | "self_thread";

/**
 * Сообщение заказчика специалисту. Порядок проверок — порядок их силы: блокировка
 * и выключенный профиль старше потолков, потолки старше формы текста (тот же
 * порядок, которым BG проверяет отключения перед квотой).
 *
 * Выключенный профиль **новый** разговор не принимает: человек убрал себя с карты,
 * и дверь снаружи закрылась вместе с карточкой. Уже начатую нитку он читает и
 * отвечает — иначе выключатель молча съедал бы чужой заданный вопрос.
 */
export function validateCustomerPost(
  body: string,
  ctx: {
    blocked: boolean;
    profileEnabled: boolean;
    threadExists: boolean;
    self: boolean;
    todayCount: number;
    unansweredCount: number;
    /**
     * Есть ли вложение или точка на карте (слайс FP). Сообщение из одного снимка
     * законно: файл сам по себе высказывание, и требовать к нему подпись значило бы
     * заставлять человека писать «вот фото».
     */
    withMedia?: boolean;
  },
): Ok | Bad<ProPostReason> {
  if (ctx.self) return { ok: false, reason: "self_thread" };
  if (ctx.blocked) return { ok: false, reason: "blocked" };
  if (!ctx.profileEnabled && !ctx.threadExists) return { ok: false, reason: "profile_off" };
  const text = body.trim();
  if (!text && !ctx.withMedia) return { ok: false, reason: "body_required" };
  if (body.length > PRO_BODY_CHARS) return { ok: false, reason: "body_too_long" };
  if (ctx.todayCount >= PRO_DAILY_MESSAGES) return { ok: false, reason: "daily_limit" };
  if (ctx.unansweredCount >= PRO_UNANSWERED) return { ok: false, reason: "unanswered_limit" };
  return { ok: true };
}

export type ProReplyReason = "body_required" | "body_too_long";

/**
 * Ответ специалиста потолками заказчика не связан: он отвечает на заданный вопрос,
 * а не начинает разговор. Блокировка ответу не мешает — объяснить её словами
 * специалист вправе, и это честнее молчания (дословно решение BQ).
 */
export function validateSpecialistReply(
  body: string,
  opts: { withMedia?: boolean } = {},
): Ok | Bad<ProReplyReason> {
  const text = body.trim();
  if (!text && !opts.withMedia) return { ok: false, reason: "body_required" };
  if (body.length > PRO_BODY_CHARS) return { ok: false, reason: "body_too_long" };
  return { ok: true };
}

/** Причина блокировки — тот же порог, что у причины отказа во всём проекте. */
export function validateBlockReason(raw: string): Ok | Bad<"reason_required"> {
  return raw.trim().length >= PRO_BLOCK_REASON_CHARS
    ? { ok: true }
    : { ok: false, reason: "reason_required" };
}

/**
 * Непрочитано ли для этой стороны. Считается **на человека** (как чат команды BP,
 * а не как нитка покупателя в BQ): нитка адресована лично, и гасить значок друг
 * за друга тут некому — у специалиста нет смены.
 */
export function unreadFor(
  thread: { lastMessageAt: Date; specialistReadAt: Date | null; customerReadAt: Date | null },
  side: ProSide,
): boolean {
  const seen = side === "SPECIALIST" ? thread.specialistReadAt : thread.customerReadAt;
  return !seen || seen.getTime() < thread.lastMessageAt.getTime();
}

/** Моя сторона в нитке. Третьей стороны у нитки нет — незваный не читает её вовсе. */
export function sideOf(
  thread: { specialistUserId: string; customerUserId: string },
  userId: string,
): ProSide | null {
  if (thread.specialistUserId === userId) return "SPECIALIST";
  if (thread.customerUserId === userId) return "CUSTOMER";
  return null;
}

/**
 * Писать в закрытую нитку. Закрыть её вправе **любая сторона** (слайс FL), и правило
 * одно: нельзя писать в нитку, закрытую **другой** стороной. Свою блокировку сторона
 * снимает сама, а объяснить её словами вправе тот, кто закрыл (дословно решение BQ о
 * блокировке у магазина).
 *
 * Пустая сторона у живых строк читается как `SPECIALIST`: до слайса закрыть мог только
 * он, и выдумывать прежним блокировкам другую сторону нельзя.
 */
export function postBlockedFor(
  side: ProSide,
  thread: { blockedAt: Date | null; blockedBySide?: ProSide | null },
): boolean {
  if (!thread.blockedAt) return false;
  return (thread.blockedBySide ?? "SPECIALIST") !== side;
}

/**
 * Первое сообщение **специалиста** — четвёртая дверь той же нитки (слайс FL,
 * преподаватель пишет своему ученику).
 *
 * У ответа специалиста потолков нет вовсе (`validateSpecialistReply`): он отвечает на
 * заданный вопрос. Инициатор обязан идти под теми же числами, что человек с другой
 * стороны, — иначе дверь, которую мы только что открыли, годилась бы, чтобы завалить
 * ученика сообщениями. Поэтому проверка та же, что у заказчика, а не её копия.
 */
export function validateInstructorPost(
  body: string,
  ctx: {
    blocked: boolean;
    self: boolean;
    todayCount: number;
    unansweredCount: number;
    withMedia?: boolean;
  },
): Ok | Bad<ProPostReason> {
  return validateCustomerPost(body, {
    blocked: ctx.blocked,
    self: ctx.self,
    withMedia: ctx.withMedia,
    // Дверь уже открыта правилом занятия (`instructorToStudentAllowed`), и выключенного
    // профиля у неё быть не может: профиль тут не при чём.
    profileEnabled: true,
    threadExists: true,
    todayCount: ctx.todayCount,
    unansweredCount: ctx.unansweredCount,
  });
}
