/**
 * Кому принадлежит заказ (слайс FU, задание § 2.2: «заказ привязан к сессии или куке,
 * что его создала»).
 *
 * Вошедший опознаётся сеансом, гость — своей кукой: покупать можно без учётной записи,
 * и требовать вход там, где человек просто платит продавцу, незачем. Ключ владельца
 * **непредсказуем** (32 знака hex у гостя, значение сеанса у вошедшего), и из него же
 * выводится CSRF-токен — тем самым `HMAC`, которым это сделано в CP: нападающий умеет
 * заставить браузер послать cookie, но не прочитать его.
 *
 * Нет секрета — токена нет, и привязка счёта отказывает (правило `csrfOk`): тихое
 * «проверки нет» означало бы проверку, которой нет.
 */
import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { csrfTokenFor } from "@/lib/csrf";
import { authSessionCookieName } from "@/lib/session";

/** Кука покупателя-гостя. Год: заказ живёт минуты, но вернуться к нему можно позже. */
export const BUYER_COOKIE = "trn_buyer";
export const BUYER_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;

/** Ключ владельца заказа или `null`, если ни сеанса, ни куки ещё нет. */
export async function readOwnerKey(): Promise<string | null> {
  const jar = await cookies();
  const session = jar.get(authSessionCookieName())?.value;
  if (session) return `s:${session}`;
  const buyer = jar.get(BUYER_COOKIE)?.value;
  return buyer ? `b:${buyer}` : null;
}

/** Новый ключ гостя. Зовётся только маршрутом создания заказа: cookie пишут они. */
export function newBuyerKey(): string {
  return randomBytes(16).toString("hex");
}

/** Токен против подделки запроса для этого владельца. */
export function ownerCsrf(ownerKey: string): string | null {
  return csrfTokenFor(ownerKey);
}

/** Тот же владелец или нет. Сравнение простое: это наше же значение, а не чужой ключ. */
export function sameOwner(a: string | null | undefined, b: string | null | undefined): boolean {
  return Boolean(a && b && a === b);
}
