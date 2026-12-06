/**
 * Передача освободившегося места первому в очереди (слайс EA).
 *
 * Живёт отдельно от действий и от прогона, потому что звать её обязаны оба: отмена записи
 * человеком и прогон истёкших удержаний. Вторая копия правила разошлась бы с первой
 * (прецедент `applyDeltas` в BI: «у остатка один автор»).
 *
 * Передача **не уменьшает** `bookedSeats`: место переходит из записи в удержание, то есть
 * занято по-прежнему. Освобождать его нужно ровно тогда, когда передать некому.
 */
import type { Prisma } from "@prisma/client";
import { holdUntilFor } from "@/lib/classes/waitlist";

export type HandoffResult =
  /** Место обещано человеку: `bookedSeats` не трогаем, ему уходит весть. */
  | { kind: "offered"; entryId: string; userId: string; holdUntil: Date }
  /** Передать некому (пустая очередь или до начала слишком мало) — место освобождаем. */
  | { kind: "released" };

/**
 * Передать одно место. Зовётся **внутри транзакции**, чтобы не возникло состояния, когда
 * запись снята, а место ни за кем не закреплено и не возвращено в слот.
 */
export async function handoffSeat(
  tx: Prisma.TransactionClient,
  slot: { id: string; startsAt: Date; status: "SCHEDULED" | "CANCELLED" },
  now: Date,
): Promise<HandoffResult> {
  if (slot.status !== "SCHEDULED") return { kind: "released" };
  const holdUntil = holdUntilFor(slot, now);
  // До начала слишком мало времени: место честнее освободить, чем обещать его тому, кто
  // уже не успеет увидеть весть.
  if (!holdUntil) return { kind: "released" };

  const next = await tx.classWaitlist.findFirst({
    where: { slotId: slot.id, status: "WAITING" },
    orderBy: { createdAt: "asc" },
    select: { id: true, userId: true },
  });
  if (!next) return { kind: "released" };

  // Условный `updateMany` по прежнему состоянию: два одновременных освобождения не
  // обещают одно и то же место двоим.
  const claimed = await tx.classWaitlist.updateMany({
    where: { id: next.id, status: "WAITING" },
    data: { status: "OFFERED", offeredAt: now, holdUntil },
  });
  if (claimed.count === 0) return { kind: "released" };
  return { kind: "offered", entryId: next.id, userId: next.userId, holdUntil };
}
