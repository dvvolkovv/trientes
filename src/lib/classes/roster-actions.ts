/**
 * Работа с группой занятия пачкой (слайс GZ): рассылка, напоминание, отметка прихода —
 * чистые правила, без Prisma.
 *
 * Рассылка уходит **в личные нитки** (`SpecialistThread`, DB) от того, кто нажал: своей
 * ленты «сообщения группы» не заводим — это была бы шестая модель непрочитанного
 * (отказы BP, BQ, DB, DN, ED, FF).
 */

/** Сколько человек можно взять за раз. Сторож от случайного «выбрать всех» в большом зале. */
export const BULK_MAX = 60;

/**
 * Одна рассылка в сутки на занятие. Сообщение приходит каждому лично, и без потолка это
 * стало бы рассылкой без согласия (правило BG). Отправка **одному** рассылкой не
 * считается: это обычное сообщение со своими потолками нитки.
 */
export const GROUP_MESSAGE_GAP_MS = 24 * 3600_000;

/** Своё напоминание не чаще раза в сутки на запись: автоматическое уже уходит (DZ). */
export const MANUAL_REMIND_GAP_MS = 24 * 3600_000;

export type BulkReason = "empty" | "too_many";

/** Общая проверка набора: пустой выбор — отказ со словами, а не тихое «ничего не вышло». */
export function validateBulkSelection(ids: readonly string[]): { ok: true; ids: string[] } | { ok: false; reason: BulkReason } {
  const clean = Array.from(new Set(ids.map((s) => (typeof s === "string" ? s.trim() : "")).filter(Boolean)));
  if (clean.length === 0) return { ok: false, reason: "empty" };
  if (clean.length > BULK_MAX) return { ok: false, reason: "too_many" };
  return { ok: true, ids: clean };
}

export type GroupSendReason = "too_soon";

/**
 * Можно ли слать группе. Потолок считается **по занятию**, а не по человеку: пятнадцать
 * личных сообщений одним нажатием это одно действие студии.
 */
export function groupSendAllowed(
  slot: { groupMessageAt: Date | null },
  recipients: number,
  now: Date = new Date(),
): { ok: true; counts: boolean } | { ok: false; reason: GroupSendReason } {
  const counts = recipients > 1;
  if (!counts) return { ok: true, counts };
  if (slot.groupMessageAt && now.getTime() - slot.groupMessageAt.getTime() < GROUP_MESSAGE_GAP_MS) {
    return { ok: false, reason: "too_soon" };
  }
  return { ok: true, counts };
}

/**
 * Кому из выбранных уйдёт напоминание. Молча пропустить нельзя — число пропущенных
 * возвращается и называется словами (правило BK о молчаливом обрезании).
 */
export function splitRemindable(
  rows: readonly { id: string; manualRemindedAt: Date | null; status: string }[],
  now: Date = new Date(),
): { send: string[]; skipped: number } {
  const send: string[] = [];
  let skipped = 0;
  for (const r of rows) {
    const live = r.status !== "CANCELLED";
    const fresh = !r.manualRemindedAt || now.getTime() - r.manualRemindedAt.getTime() >= MANUAL_REMIND_GAP_MS;
    if (live && fresh) send.push(r.id);
    else skipped += 1;
  }
  return { send, skipped };
}
