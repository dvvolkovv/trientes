/**
 * Лист ожидания на занятии (слайс EA, ТЗ конструктора занятий «Вместимость: мест на
 * слот, лист ожидания»). Спека
 * `docs/superpowers/specs/2026-12-06-wpp-schedule-exceptions-waitlist-design.md`.
 *
 * Модуль чистый, без Prisma: на вопросы «можно ли встать в очередь» и «живо ли
 * приглашение» обязан отвечать один и тот же код у экрана, у действия и у прогона
 * воркера — вторая копия правила разошлась бы с первой (прецеденты `canTransition` BF и
 * `liveAccess` DZ).
 *
 * Главное решение: **лист — это удержание места, а не рассылка «место освободилось»**.
 * Простая весть всем в очереди превращает лист в гонку, где пятеро получают письмо, а
 * успевает один; это объявление, а не очередь. Поэтому место передаётся первому и
 * держится за ним, а `bookedSeats` при передаче не меняется — мест по-прежнему нет, и
 * это правда: одно обещано конкретному человеку (у числа один автор, правило BI).
 */
import type { SlotView } from "@/lib/classes/rules";
import { seatsLeft } from "@/lib/classes/rules";

/** Сколько держится обещанное место. Час — чтобы человек успел увидеть весть. */
export const WAITLIST_HOLD_MIN = 60;
/**
 * Ближе этого к началу передачи не делаем вовсе: удержание за десять минут до занятия
 * убивает место, вместо того чтобы отдать его тому, кто смотрит на страницу сейчас.
 */
export const WAITLIST_MIN_HOLD_MIN = 10;
/** Очередей на человека: защита от «встал в очередь во всех студиях города». */
export const MAX_USER_WAITLIST = 10;
/** Очередь длиннее сотни — не очередь: место до конца списка не дойдёт никогда. */
export const MAX_SLOT_WAITLIST = 100;

export type WaitlistStatus = "WAITING" | "OFFERED" | "CONVERTED" | "LEFT" | "EXPIRED";

/**
 * Причины отказа — списком, а не только типом: тест границы требует подпись каждой из них
 * (приём `LIVE_REASONS` в DZ и `AD_DIFF_FIELDS` в CE), иначе новая причина вышла бы на
 * экран кодом.
 */
export const WAITLIST_REASONS = [
  "no_capacity",
  "slot_cancelled",
  "slot_started",
  "seats_available",
  "already_booked",
  "already_waiting",
  "too_many",
  "slot_crowded",
] as const;
export type WaitlistReason = (typeof WAITLIST_REASONS)[number];

/**
 * Можно ли встать в очередь. Один ответ на экран (рисовать ли кнопку) и на действие.
 *
 * У занятия **без ограничения мест** (слайс DZ) листа не бывает по построению: мест
 * всегда хватает, и кнопка была бы обманкой (правило BI). Свободное место тоже не повод
 * занимать очередь — надо записываться.
 */
export function waitlistAllowed(
  slot: SlotView,
  ctx: {
    now: Date;
    alreadyBooked: boolean;
    alreadyWaiting: boolean;
    userEntries: number;
    slotEntries: number;
  },
): { ok: true } | { ok: false; reason: WaitlistReason } {
  if (slot.capacity === null) return { ok: false, reason: "no_capacity" };
  if (slot.status !== "SCHEDULED") return { ok: false, reason: "slot_cancelled" };
  if (slot.startsAt.getTime() <= ctx.now.getTime()) return { ok: false, reason: "slot_started" };
  if (ctx.alreadyBooked) return { ok: false, reason: "already_booked" };
  if (ctx.alreadyWaiting) return { ok: false, reason: "already_waiting" };
  const left = seatsLeft(slot);
  if (left !== null && left > 0) return { ok: false, reason: "seats_available" };
  if (ctx.userEntries >= MAX_USER_WAITLIST) return { ok: false, reason: "too_many" };
  if (ctx.slotEntries >= MAX_SLOT_WAITLIST) return { ok: false, reason: "slot_crowded" };
  return { ok: true };
}

/**
 * До какого мгновения держать место за первым в очереди.
 *
 * `null` — удержания не делаем: до начала слишком мало времени, и место честнее
 * освободить обычным путём, чем обещать его тому, кто уже не успеет.
 */
export function holdUntilFor(slot: { startsAt: Date }, now: Date): Date | null {
  const msLeft = slot.startsAt.getTime() - now.getTime();
  if (msLeft <= WAITLIST_MIN_HOLD_MIN * 60_000) return null;
  const hold = now.getTime() + WAITLIST_HOLD_MIN * 60_000;
  return new Date(Math.min(hold, slot.startsAt.getTime()));
}

/**
 * Живо ли приглашение — то есть можно ли занять обещанное место.
 *
 * Решающей проверкой остаётся условный `updateMany` по `status` и `holdUntil` в самом
 * действии: два нажатия по одному приглашению иначе дали бы две записи, а истёкшее
 * секунду назад — молча записало бы человека на место, которое уже ушло следующему.
 */
export function offerAcceptable(
  entry: { status: WaitlistStatus; holdUntil: Date | null },
  slot: SlotView,
  now: Date,
): boolean {
  if (entry.status !== "OFFERED") return false;
  if (!entry.holdUntil || entry.holdUntil.getTime() <= now.getTime()) return false;
  if (slot.status !== "SCHEDULED") return false;
  return slot.startsAt.getTime() > now.getTime();
}

/**
 * Место в очереди, как его называют человеку: ждущие считаются по времени постановки, и
 * обещанное кому-то место занимает первую позицию — иначе второй в очереди читал бы
 * «вы первый» при живом приглашении у другого.
 */
export function queuePosition(
  entries: readonly { id: string; status: WaitlistStatus; createdAt: Date }[],
  entryId: string,
): number | null {
  const live = entries
    .filter((e) => e.status === "WAITING" || e.status === "OFFERED")
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const idx = live.findIndex((e) => e.id === entryId);
  return idx < 0 ? null : idx + 1;
}
