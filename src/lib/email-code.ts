// Вход и регистрация кодом из письма (слайс IM). Шесть цифр на почту, живут
// десять минут, срабатывают один раз — та же механика, что у сброса пароля
// (17.11), только без ссылки: человек набирает код на том же экране, где
// назвал почту. Без кода учётка не заводится: ящик и есть способ вернуть
// доступ, поэтому он обязан быть доказан с первого дня.
//
// Чистая часть здесь, работа с базой — в маршрутах /api/auth/email-code/*.

import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
export { EMAIL_CODE_RESEND_MS, suggestUsernameFromEmail } from "@/lib/email-code-shared";

/** Десять минут — столько живёт код. */
export const EMAIL_CODE_TTL_MS = 10 * 60 * 1000;
/** После стольких неверных наборов код сгорает: шесть цифр иначе перебираются. */
export const EMAIL_CODE_MAX_ATTEMPTS = 5;
/** Окно счёта просьб о коде. */
export const EMAIL_CODE_WINDOW_MS = 60 * 60 * 1000;
/** Просьб с одного адреса в окно. */
export const EMAIL_CODE_MAX_BY_IP = 10;
/** Писем на один ящик в окно — ящик чужой, засыпать его нельзя. */
export const EMAIL_CODE_MAX_BY_MAILBOX = 3;

export const EMAIL_CODE_IDENTIFIER_PREFIX = "__mailcode__";

/**
 * Строка счёта в `LoginAttempt`. Приставка обязательна: счёт по адресу
 * считает строки по ней, и без неё просьбы о коде попали бы в ограничитель
 * входа паролем.
 */
export function emailCodeIdentifier(email: string): string {
  return `${EMAIL_CODE_IDENTIFIER_PREFIX}:${email}`;
}

/**
 * Строка счёта **набора** кода. Своя, а не та же, что у просьбы о коде: иначе
 * удачный и неудачный набор съедали бы потолок писем на ящик, и вход по коду
 * упирался бы в «слишком часто» (живой прогон 24.12). Приставка не начинается
 * с `__mailcode__`, поэтому счёт просьб по адресу её не берёт.
 */
export function emailCodeCheckIdentifier(email: string): string {
  return `__mailcheck__:${email}`;
}

export function generateEmailCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

function secretKey(): string {
  return process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET ?? "trientes-email-code-dev";
}

/**
 * HMAC кода с ящиком. Голый sha256 тут не годится: кодов всего миллион, и
 * дамп таблицы давал бы ответ перебором за доли секунды. Ящик внутри подписи
 * — чтобы код, выданный одному адресу, не подошёл к строке другого.
 */
export function hashEmailCode(email: string, code: string, secret: string = secretKey()): string {
  return createHmac("sha256", secret).update(`${email.length}:${email}|${code}`).digest("hex");
}

export function emailCodeMatches(email: string, code: string, hash: string, secret?: string): boolean {
  const a = Buffer.from(hashEmailCode(email, code, secret), "hex");
  const b = Buffer.from(hash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Набранный код: только шесть цифр; пробелы и дефисы из письма прощаем. */
export function parseEmailCode(raw: unknown): string | null {
  const v = String(raw ?? "").replace(/[\s-]/g, "");
  return /^\d{6}$/.test(v) ? v : null;
}

export function emailCodeExpiry(now: Date = new Date()): Date {
  return new Date(now.getTime() + EMAIL_CODE_TTL_MS);
}

export type EmailCodeState = "valid" | "used" | "expired" | "burned";

export function emailCodeState(
  row: { expiresAt: Date; usedAt?: Date | null; attempts: number },
  now: Date = new Date(),
): EmailCodeState {
  if (row.usedAt) return "used";
  if (row.attempts >= EMAIL_CODE_MAX_ATTEMPTS) return "burned";
  if (row.expiresAt.getTime() <= now.getTime()) return "expired";
  return "valid";
}

export function evalEmailCodeLimit(c: { requestsByIp: number; requestsByMailbox: number }): {
  blocked: boolean;
} {
  return {
    blocked: c.requestsByIp >= EMAIL_CODE_MAX_BY_IP || c.requestsByMailbox >= EMAIL_CODE_MAX_BY_MAILBOX,
  };
}

/** Кандидаты ника по очереди: сперва названный, потом с хвостом цифр. */
export function usernameCandidates(base: string, tries = 5, rnd: () => number = Math.random): string[] {
  const out = [base];
  for (let i = 1; i < tries; i++) {
    out.push(`${base.slice(0, 27)}${Math.floor(rnd() * 10000)}`);
  }
  return out;
}
