/**
 * Обращения в поддержку (слайс GY, ТЗ аналитика, раздел «Кабинет администрации»,
 * пункт 1).
 *
 * Своей переписки у обращения нет вовсе: отвечает смена ниткой дела (AO) — она уже
 * приватна, уже привязана к делу, уже видна заявителю и уже останавливает часы срока.
 * Здесь только то, с чем человек пришёл: тема, текст и, если речь о предприятии, ссылка
 * на него.
 *
 * Темы живут в коде, а не строками в базе: ключу нужны слова на тринадцати языках, а
 * строка из базы вышла бы на экран пустой (развилка DX, болезнь уборки AU).
 */
import type { SupportTopic } from "@prisma/client";

/** Темы дословно по ТЗ: оплата, кэшбэк, заказ, аккаунт, KYB, другое. */
export const SUPPORT_TOPICS: SupportTopic[] = [
  "PAYMENT",
  "CASHBACK",
  "ORDER",
  "ACCOUNT",
  "KYB",
  "OTHER",
];

export function isSupportTopic(raw: unknown): raw is SupportTopic {
  return typeof raw === "string" && (SUPPORT_TOPICS as string[]).includes(raw);
}

export const SUPPORT_BODY_MIN = 10;
export const SUPPORT_BODY_MAX = 4000;

/**
 * Пределы. Счёт идёт **до** работы (приём BC): отказ должен прийти словами, а не
 * после того, как дело уже заведено.
 *
 * Несколько открытых обращений законны — это разные вопросы, — но не десяток: смена
 * из одного человека иначе разбирает чужой поток вместо работы.
 */
export const SUPPORT_PER_DAY = 5;
export const SUPPORT_OPEN_MAX = 3;

export type SupportBlocker =
  | "topic_invalid"
  | "body_too_short"
  | "body_too_long"
  | "daily_limit"
  | "open_limit";

export type SupportInput = {
  topic: unknown;
  body: unknown;
  /** Обращений за сутки и открытых — считает вызывающий, до записи. */
  todayCount: number;
  openCount: number;
};

export type SupportParsed = { topic: SupportTopic; body: string };

/**
 * Разбор и пределы одним местом: его же читает экран, чтобы погасить кнопку со
 * словами, а не молча (правило BG).
 */
export function parseSupportInput(
  input: SupportInput,
): { ok: true; value: SupportParsed } | { ok: false; reason: SupportBlocker } {
  if (!isSupportTopic(input.topic)) return { ok: false, reason: "topic_invalid" };
  const body = typeof input.body === "string" ? input.body.trim() : "";
  if (body.length < SUPPORT_BODY_MIN) return { ok: false, reason: "body_too_short" };
  if (body.length > SUPPORT_BODY_MAX) return { ok: false, reason: "body_too_long" };
  if (input.todayCount >= SUPPORT_PER_DAY) return { ok: false, reason: "daily_limit" };
  if (input.openCount >= SUPPORT_OPEN_MAX) return { ok: false, reason: "open_limit" };
  return { ok: true, value: { topic: input.topic, body } };
}

/**
 * Ссылок в тексте не запрещаем — в отличие от рассылки подписчикам (BG): получатель
 * здесь мы сами, и человеку нужно показать нам ссылку на свой заказ или паспорт.
 */

/** Заголовок дела: тема словом не годится — очередь должна читаться глазом. */
export function supportCaseTitle(topic: SupportTopic, body: string): string {
  const head = body.replace(/\s+/g, " ").trim().slice(0, 80);
  return `${topic}: ${head}`;
}
