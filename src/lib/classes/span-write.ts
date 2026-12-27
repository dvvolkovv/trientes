import type { Prisma } from "@prisma/client";

/**
 * Расклеить запись на несколько сеансов (слайс JM): поглощённые сеансы возвращаются в
 * расписание свободными, первый — к своей прежней длине. Зовётся, когда склеенная запись
 * снята до начала: место освободилось, и держать время, которое никто не берёт, незачем.
 *
 * Поглощённые сеансы за это время никто занять не мог: их время покрыто растянутым
 * первым, и проверки пересечения (JF, JG, JK) не дали бы поставить туда новое.
 */
export async function unmergeSlot(tx: Prisma.TransactionClient, slotId: string): Promise<number> {
  const s = await tx.classSlot.findUnique({ where: { id: slotId }, select: { spanCount: true, baseEndsAt: true } });
  if (!s || s.spanCount <= 1 || !s.baseEndsAt) return 0;
  const restored = await tx.classSlot.updateMany({
    where: { mergedIntoId: slotId, status: "CANCELLED" },
    data: { status: "SCHEDULED", mergedIntoId: null, cancelledAt: null },
  });
  await tx.classSlot.update({ where: { id: slotId }, data: { endsAt: s.baseEndsAt, baseEndsAt: null, spanCount: 1 } });
  return restored.count;
}
