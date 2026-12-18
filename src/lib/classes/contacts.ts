/**
 * Контакты ученика в рабочем листе студии (слайс GZ).
 *
 * Почта и телефон человека приватны по умолчанию (уровни видимости GD), и студия с
 * учеником не связаны общим членством — то есть по уровням она их не видит вовсе.
 * Показать их «из учётной карточки» нельзя: это решение человека, а не наше.
 *
 * Поэтому согласие — своя строка на пару «ученик × предприятие». Не на запись, как
 * согласие на имя (FL): имя относится к одному занятию, а телефон — утверждение «я
 * доверяю этой студии писать и звонить мне». Десять галочек на десять записей это не
 * минимизация, а шум, который перестают читать; зато отзыв один и действует сразу везде.
 *
 * Состояние **выводится из штампов**, своей колонки под него нет (правила AS, BC).
 */

/** Повтор просьбы не раньше суток: просьба раз в час — это давление, а не просьба. */
export const CONTACT_REQUEST_GAP_MS = 24 * 3600_000;

export type ContactShareRow = {
  sharedAt: Date | null;
  requestedAt: Date | null;
  /// Когда человек закрыл доступ. Нужен не для запрета, а для слов: отзыв **позже**
  /// просьбы и есть ответ на неё, и после него студии нельзя писать «ждём ответа», а
  /// человеку — «студия просит» (правила AI, DN, FL о своих словах стороны).
  revokedAt?: Date | null;
} | null;

export type ContactState = "shared" | "asked" | "none";

/** Открыты ли контакты студии прямо сейчас. Отзыв читается тем же запросом (правило FJ). */
export function contactState(row: ContactShareRow): ContactState {
  if (!row) return "none";
  if (row.sharedAt) return "shared";
  if (row.requestedAt) {
    // Человек открыл и закрыл доступ после просьбы — просьба отвечена, и «ждём ответа»
    // было бы неправдой (найдено живым прогоном 18.12.2026). Новая просьба — новый
    // штамп, и состояние снова станет «asked».
    const answered = row.revokedAt ? row.revokedAt.getTime() > row.requestedAt.getTime() : false;
    if (!answered) return "asked";
  }
  return "none";
}

export type ContactRequestReason = "already_shared" | "too_soon";

/**
 * Можно ли просить контакты. Уже открыты — просить нечего (правило BI: кнопки там нет
 * вовсе, а прямой вызов отвечает словами).
 */
export function contactRequestAllowed(
  row: ContactShareRow,
  now: Date = new Date(),
): { ok: true } | { ok: false; reason: ContactRequestReason } {
  if (row?.sharedAt) return { ok: false, reason: "already_shared" };
  if (row?.requestedAt && now.getTime() - row.requestedAt.getTime() < CONTACT_REQUEST_GAP_MS) {
    return { ok: false, reason: "too_soon" };
  }
  return { ok: true };
}

/**
 * Что показать студии. Контакты отдаются **только** при живом согласии: нет его — нет и
 * полей, а не «пустые строки» (забытая проверка должна давать пустоту, а не утечку).
 */
export function visibleContacts(
  state: ContactState,
  user: { email: string | null; phone: string | null },
): { phone: string | null; email: string | null } {
  if (state !== "shared") return { phone: null, email: null };
  return { phone: user.phone ?? null, email: user.email ?? null };
}

/** Есть ли что открывать: без телефона и почты в профиле согласие ничего не даёт. */
export function contactsShareable(user: { email: string | null; phone: string | null }): boolean {
  return Boolean(user.email || user.phone);
}
