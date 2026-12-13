/**
 * Дверь «написать преподавателю» (слайс FK, решение D2 разбора от 10 декабря).
 *
 * Своего мессенджера не заводим: нитка «человек ↔ человек» есть с DB, одна на пару, со
 * своим непрочитанным и своей блокировкой. Эта дверь отличается от двух прежних
 * (`writeToSpecialist`, `writeToMiniSeller`) **только тем, чем открывается** — дословно
 * приём DN.
 *
 * Открывают её **два условия разом**: запись на занятие (основание обратиться) и
 * названное имя преподавателя (право его назвать — те же два согласия DD, которыми его
 * называет расписание и строка оценки в FJ). Писать безымянному нельзя: «преподаватель
 * занятия» — должность, а не человек, и для вопросов к студии есть своя дверь (FI).
 */

/**
 * Сколько дней после начала занятия дверь ещё открыта. Вечная дверь к личной переписке
 * по занятию, которое было год назад, — не дверь, а право; тридцать дней покрывают и
 * «спасибо», и «болит после занятия, что делать».
 */
export const INSTRUCTOR_CHAT_DAYS_AFTER = 30;

export type InstructorChatReason =
  | "booking_cancelled"
  | "slot_cancelled"
  | "window_closed"
  | "not_named";

/**
 * Можно ли написать преподавателю **по этой записи**. Отказ всегда с причиной: у
 * исчезнувшей кнопки должны быть слова (правило BG).
 *
 * Отменённая запись двери не открывает: человек на занятие не идёт. Отменённое занятие —
 * тоже: о нём говорят со студией, она его и сняла (FI). Уже начатая нитка этим правилом
 * не закрывается никогда — ответы идут обычным путём ответа (`postProReply`), иначе часы съедали бы
 * чужой заданный вопрос (дословно решение DB о выключенном профиле).
 */
export function instructorChatAllowed(
  booking: { status: string },
  slot: { startsAt: Date; status: string },
  ctx: { named: boolean; now?: Date },
): { ok: true } | { ok: false; reason: InstructorChatReason } {
  if (booking.status === "CANCELLED") return { ok: false, reason: "booking_cancelled" };
  if (slot.status !== "SCHEDULED") return { ok: false, reason: "slot_cancelled" };
  const now = ctx.now ?? new Date();
  const closesAt = slot.startsAt.getTime() + INSTRUCTOR_CHAT_DAYS_AFTER * 24 * 3600_000;
  if (now.getTime() > closesAt) return { ok: false, reason: "window_closed" };
  // Имя — последним: порядок проверок это порядок слов на экране, и «преподаватель не
  // назван» у отменённого занятия сбивало бы с толку.
  if (!ctx.named) return { ok: false, reason: "not_named" };
  return { ok: true };
}

export type StudentChatReason =
  | "not_instructor"
  | "booking_cancelled"
  | "slot_cancelled"
  | "window_closed";

/**
 * Обратная дверь той же нитки (слайс FL): **преподаватель пишет своему ученику**.
 *
 * Инициировать вправе только **назначенный инструктор** этого занятия, а не любой
 * носитель права `classes`: личная нитка это разговор двух людей, а у студии своя дверь —
 * нитка с магазином (BQ, пометка «по занятию» FI).
 *
 * Окно то же, что у двери ученика (`INSTRUCTOR_CHAT_DAYS_AFTER`): второго числа рядом с
 * первым не заводим, иначе у одного разговора два срока. Согласия на имя эта дверь не
 * требует: писать можно и не зная имени.
 */
export function instructorToStudentAllowed(
  booking: { status: string },
  slot: { startsAt: Date; status: string; instructorUserId: string | null },
  ctx: { userId: string; now?: Date },
): { ok: true } | { ok: false; reason: StudentChatReason } {
  if (!slot.instructorUserId || slot.instructorUserId !== ctx.userId) {
    return { ok: false, reason: "not_instructor" };
  }
  if (booking.status === "CANCELLED") return { ok: false, reason: "booking_cancelled" };
  if (slot.status !== "SCHEDULED") return { ok: false, reason: "slot_cancelled" };
  const now = ctx.now ?? new Date();
  const closesAt = slot.startsAt.getTime() + INSTRUCTOR_CHAT_DAYS_AFTER * 24 * 3600_000;
  if (now.getTime() > closesAt) return { ok: false, reason: "window_closed" };
  return { ok: true };
}
