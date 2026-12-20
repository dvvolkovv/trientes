/**
 * Билет на занятие. В базе лежит только sha256: дамп таблицы не должен давать чужие
 * билеты. Сама ссылка — предъявитель, как бумажный билет и как копия чека (CK): читает
 * тот, у кого она есть, и показывают её QR-кодом с экрана телефона.
 */
import { createHash, randomBytes } from "node:crypto";

export function generateTicketToken(): string {
  return randomBytes(24).toString("base64url");
}

export function hashTicketToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Наш адрес — один на сборку ссылки и на разбор отсканированного кода (слайс HP). */
export function ticketOrigin(): string {
  return (process.env.PUBLIC_ORIGIN ?? "https://trientes.org").replace(/\/+$/, "");
}

export function ticketUrl(locale: string, token: string): string {
  return `${ticketOrigin()}/${locale}/ticket/${token}`;
}
