/**
 * Разбор отсканированного кода билета (слайс HP) — чистые правила, без Prisma.
 *
 * QR билета несёт ссылку `https://trientes.org/{язык}/ticket/<токен>` (DI). Разбираем её
 * **парсером адресов, а не регуляркой** (правило CP): «начинается на https://trientes.org»
 * читает `https://trientes.org@evil.example/ru/ticket/x` как наш адрес, а `URL` — как
 * логин на чужом хосте. Чужой код отвергается своим словом: человеку у двери важно знать,
 * что это не билет Trientes, а не услышать «не знаю такого».
 */

/** Токен билета: 24 байта base64url (`generateTicketToken`). */
const TOKEN_RE = /^[A-Za-z0-9_-]{32}$/;

export type TicketCodeReason =
  /** Прочитали код, но это не адрес и не токен. */
  | "unknown"
  /** Адрес нашего вида, но чужого хоста — чей-то чужой код. */
  | "foreign";

export type TicketCode = { ok: true; token: string } | { ok: false; reason: TicketCodeReason };

function hostMatches(host: string, origin: string): boolean {
  try {
    return host.toLowerCase() === new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Содержимое кода → токен билета.
 *
 * Голый токен принимается наравне с адресом: распечатанный билет бывает обрезан, а форма
 * токена закреплена кодировщиком — выдумать её нельзя, и сервер всё равно ищет запись по
 * sha256.
 */
export function parseTicketCode(raw: string, origin: string): TicketCode {
  const text = raw.trim();
  if (!text) return { ok: false, reason: "unknown" };
  if (TOKEN_RE.test(text)) return { ok: true, token: text };

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, reason: "unknown" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, reason: "unknown" };

  // Путь: /{язык}/ticket/<токен>. Язык не сверяем со списком локалей — билет могли
  // открыть на языке, который мы заведём завтра, а токен от этого не меняется.
  const parts = url.pathname.split("/").filter(Boolean);
  const at = parts.indexOf("ticket");
  const token = at >= 0 ? (parts[at + 1] ?? "") : "";
  if (!TOKEN_RE.test(token)) return { ok: false, reason: "unknown" };
  if (!hostMatches(url.host, origin)) return { ok: false, reason: "foreign" };
  return { ok: true, token };
}

/**
 * За сколько до начала открывается отметка прихода.
 *
 * **Названная правка DI:** там окно начиналось с `startsAt`, и живой прогон FL записал
 * «до начала кнопок нет». Для списка это было безразлично, для двери неверно — люди
 * приходят за десять-пятнадцать минут, и «ещё рано» означало бы не сканировать вовсе.
 * Правило одно на обе двери: «пришёл в 18:50 на занятие 19:00» — факт, а не предсказание.
 */
export const ATTENDANCE_OPENS_MIN = 60;
