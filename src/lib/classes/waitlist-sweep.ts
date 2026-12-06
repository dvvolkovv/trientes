/**
 * Истёкшие удержания листа ожидания (слайс EA).
 *
 * Прогон делает ровно одно: место, обещанное человеку и не занятое им в срок, передаёт
 * следующему в очереди или возвращает в занятие. Передача — та же `handoffSeat`, что у
 * отмены записи: у числа занятых мест один автор (правило BI), и вторая копия правила
 * разошлась бы с первой.
 */
import { prisma } from "@/lib/prisma";
import { handoffSeat } from "@/lib/classes/handoff";
import { notifyWaitlistOffer } from "@/lib/classes/notify";

/** Сторож прогона: больше двухсот истёкших удержаний за пять минут — не очередь, а авария. */
const MAX_PER_RUN = 200;

export type WaitlistSweepStats = { expired: number; passedOn: number; released: number; failed: number };

export async function runClassWaitlistSweep(now: Date = new Date()): Promise<WaitlistSweepStats> {
  const stats: WaitlistSweepStats = { expired: 0, passedOn: 0, released: 0, failed: 0 };

  const rows = await prisma.classWaitlist.findMany({
    where: { status: "OFFERED", holdUntil: { lte: now } },
    orderBy: [{ holdUntil: "asc" }],
    take: MAX_PER_RUN,
    select: {
      id: true,
      slotId: true,
      slot: {
        select: {
          id: true,
          status: true,
          startsAt: true,
          endsAt: true,
          timezone: true,
          bookedSeats: true,
          product: { select: { name: true } },
          company: { select: { displayName: true } },
        },
      },
    },
  });

  for (const row of rows) {
    try {
      let handoff: { userId: string; holdUntil: Date } | null = null;
      await prisma.$transaction(async (tx) => {
        // Условный `updateMany`: удержание могло быть принято или снято секунду назад, и
        // тогда прогон не делает ничего (приём штампа напоминания DZ).
        const closed = await tx.classWaitlist.updateMany({
          where: { id: row.id, status: "OFFERED" },
          data: { status: "EXPIRED", holdUntil: null },
        });
        if (closed.count === 0) return;
        stats.expired += 1;
        const seat = await handoffSeat(tx, row.slot, now);
        if (seat.kind === "offered") {
          handoff = { userId: seat.userId, holdUntil: seat.holdUntil };
        } else {
          // Передать некому (очередь кончилась или занятие вот-вот начнётся) — место
          // возвращается в слот. Счётчик не уходит в минус (правило сверки BC).
          await tx.classSlot.update({
            where: { id: row.slot.id },
            data: { bookedSeats: { decrement: row.slot.bookedSeats > 0 ? 1 : 0 } },
          });
        }
      });

      if (handoff) {
        const seat: { userId: string; holdUntil: Date } = handoff;
        stats.passedOn += 1;
        await notifyWaitlistOffer({
          userId: seat.userId,
          productName: row.slot.product.name,
          companyName: row.slot.company.displayName,
          slot: row.slot,
          holdUntil: seat.holdUntil,
        });
      } else {
        stats.released += 1;
      }
    } catch (e) {
      stats.failed += 1;
      console.error("class_waitlist_sweep_failed", row.id, e);
    }
  }

  // Очередь начавшегося занятия гаснет: ждать нечего, а живая строка висела бы вечно.
  const stale = await prisma.classWaitlist.updateMany({
    where: {
      status: { in: ["WAITING", "OFFERED"] },
      slot: { OR: [{ startsAt: { lte: now } }, { status: "CANCELLED" }] },
    },
    data: { status: "EXPIRED", holdUntil: null },
  });
  if (stale.count > 0) stats.expired += stale.count;

  return stats;
}
