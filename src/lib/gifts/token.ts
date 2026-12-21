/**
 * Ссылка подарка — предъявитель: в базе только sha256 (та же схема, что у билета DI, копии
 * чека CK и карточки абонемента DJ). Кто ссылку держит, тот её и открывает; закреплённый за
 * ником подарок чужому всё равно не достанется — это решает `acceptAllowed`.
 */
import { createHash, randomBytes } from "node:crypto";

export function generateGiftToken(): string {
  return randomBytes(24).toString("base64url");
}

export function hashGiftToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function origin(): string {
  return (process.env.PUBLIC_ORIGIN ?? "https://trientes.org").replace(/\/+$/, "");
}

export function giftUrl(locale: string, token: string): string {
  return `${origin()}/${locale}/gift/${token}`;
}
