/**
 * Рабочий лист преподавателя (слайс FL, решение B2 разбора от 10 декабря) — чистые
 * правила, без Prisma.
 *
 * Преподаватель видит список группы с DI: `@имена входа`, состояние, отметку прихода.
 * Этот слайс добавляет к строке три вещи — имя **с согласия**, число посещённых занятий
 * и приватную заметку студии, — и каждая из них своё решение, а не оформление.
 */

/** Сколько знаков в заметке. Это памятка на одну-две фразы, а не история болезни. */
export const STUDENT_NOTE_CHARS = 1000;

export type StudentNoteReason = "note_required" | "note_too_long";

/**
 * Заметка. Пустая строка — **отказ, а не удаление**: убирают заметку своей кнопкой, и
 * два пути к одному состоянию означали бы, что случайно стёртый текст исчез молча
 * (правило BW о двух дверях).
 */
export function validateStudentNote(raw: string): { ok: true; body: string } | { ok: false; reason: StudentNoteReason } {
  const body = raw.trim();
  if (!body) return { ok: false, reason: "note_required" };
  if (body.length > STUDENT_NOTE_CHARS) return { ok: false, reason: "note_too_long" };
  return { ok: true, body };
}

/**
 * Имя человека из профиля — **без подстановки имени входа**. `specialistDisplayName`
 * подставляет его последним звеном, и для согласия это не годится: согласие показать то,
 * чего нет, ничего не даёт, и галочки у такой записи нет вовсе (правило BI).
 */
export function realNameOf(u: { firstName: string | null; lastName: string | null; name: string | null }): string {
  const full = [u.firstName, u.lastName].filter(Boolean).join(" ").trim();
  return full || (u.name ?? "").trim();
}

/** Есть ли что показывать по согласию. Нет имени в профиле — согласие бессмысленно. */
export function nameShareable(u: { firstName: string | null; lastName: string | null; name: string | null }): boolean {
  return realNameOf(u).length > 0;
}

export type RosterIdentity = {
  /** Показываем имя (согласие дано и имя в профиле есть) или `@имя входа`. */
  named: boolean;
  label: string;
};

/**
 * Как подписать человека в списке группы. Согласие читается **на момент показа**
 * (дословно правило FJ о согласиях DD): отозвал — имя исчезло тем же запросом, снимка
 * имени мы не делаем, иначе снимок пережил бы отзыв.
 */
export function rosterIdentity(booking: {
  nameSharedAt: Date | null;
  user: { username: string | null; firstName: string | null; lastName: string | null; name: string | null };
}): RosterIdentity {
  const real = realNameOf(booking.user);
  if (booking.nameSharedAt && real) return { named: true, label: real };
  return { named: false, label: `@${booking.user.username ?? "—"}` };
}
