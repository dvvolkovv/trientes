/**
 * После занятия: похвала ученику и благодарность с призывом оценить (слайс HQ) — чистые
 * правила, без Prisma.
 *
 * ТЗ («Занятия: путь клиента и тренера», путь тренера 4) просит «звёздочку или
 * отметку-поощрение, видную самому человеку в его кабинете». Взята **отметка, а не
 * шкала**: звёзды человеку отвергнуты решением B разбора от 10 декабря (публичный рейтинг
 * людей мимо юриста), а 1…5 у ученика — тот же рейтинг, пусть и приватный. Похвала это
 * факт «преподаватель вас отметил» плюс необязательная короткая фраза.
 */

/** Сколько знаков в похвале. Это одна фраза у двери, а не отзыв. */
export const PRAISE_NOTE_CHARS = 200;

/**
 * Сколько ждать после конца занятия, прежде чем благодарить. Час нужен затем, чтобы
 * похвала преподавателя вошла **в ту же весть**: два сообщения об одном занятии — спам
 * (правила BG, BP, BQ).
 */
export const THANKS_DELAY_MIN = 60;

export type PraiseReason = "not_attended" | "note_too_long";

/**
 * Хвалить можно только за посещённое занятие: похвала относится к работе на нём, и
 * отметить того, кого не видели, значило бы сказать неправду (правило BD).
 */
export function praiseAllowed(booking: { status: string }): boolean {
  return booking.status === "ATTENDED";
}

/**
 * Разбор фразы. Пустая строка законна — сама отметка уже что-то говорит; снимают похвалу
 * своей кнопкой, и два пути к одному состоянию означали бы, что отметка исчезла молча
 * (правило BW о двух дверях).
 */
export function parsePraiseNote(raw: string | null | undefined): { ok: true; note: string | null } | { ok: false; reason: "note_too_long" } {
  const note = (raw ?? "").trim();
  if (!note) return { ok: true, note: null };
  if (note.length > PRAISE_NOTE_CHARS) return { ok: false, reason: "note_too_long" };
  return { ok: true, note };
}

/**
 * Пора ли благодарить. Благодарим **только** того, чей приход отмечен: приглашать оценить
 * занятие, на котором человека не видели, — утверждение, которого мы не делали; у `NO_SHOW`
 * это была бы ложь, а у `BOOKED` мы попросту не знаем, был ли он.
 */
export function thanksDue(
  booking: { status: string; thanksSentAt: Date | null; slot: { endsAt: Date; status: string } },
  now: Date = new Date(),
): boolean {
  if (booking.status !== "ATTENDED") return false;
  if (booking.thanksSentAt) return false;
  if (booking.slot.status === "CANCELLED") return false;
  return booking.slot.endsAt.getTime() + THANKS_DELAY_MIN * 60_000 <= now.getTime();
}

/**
 * Пора ли слать **отдельную** весть о похвале. Поставленная до благодарности уходит внутри
 * неё (штамп ставится там же), поэтому здесь остаётся только поздняя: благодарность уже
 * ушла, а похвалы в ней не было.
 */
export function praiseNoticeDue(booking: {
  praisedAt: Date | null;
  praiseNotifiedAt: Date | null;
  thanksSentAt: Date | null;
}): boolean {
  if (!booking.praisedAt) return false;
  if (booking.praiseNotifiedAt) return false;
  return booking.thanksSentAt !== null;
}

export type PraiseView = { on: boolean; note: string | null };

/** Что видно про похвалу. Снимка не делаем: сняли отметку — её нет тем же запросом. */
export function praiseView(booking: { praisedAt: Date | null; praiseNote: string | null }): PraiseView | null {
  if (!booking.praisedAt) return null;
  return { on: true, note: booking.praiseNote };
}
