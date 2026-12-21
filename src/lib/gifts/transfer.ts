/**
 * Передача владения билетом и абонементом (слайс HR).
 *
 * **Единственная дверь**, которая меняет владельца: её зовёт принятие подарка и больше
 * никто. У значения один автор (правило BI; прецеденты `applyDeltas` BI, `applyFields` EE,
 * `offer-write` EN) — вторая реализация разошлась бы с первой в первый же день, а здесь
 * цена расхождения — два человека на одно место у двери зала.
 */
import type { Prisma } from "@prisma/client";
import { hashTicketToken, generateTicketToken } from "@/lib/classes/ticket";
import { hashPassToken, passTokenFor } from "@/lib/passes/code";
import { MAX_HOLDER_ACTIVE } from "@/lib/passes/rules";

export type TransferFail = "taken" | "already_booked" | "too_many";

/**
 * Билет: новый владелец, **новый предъявитель** (прежняя ссылка гаснет — так в ТЗ) и
 * сброшенные согласия с напоминанием.
 *
 * `nameSharedAt` снимается нарочно: согласие показать имя дал прежний владелец этой студии и
 * этому занятию (правило FL), и новый его не давал. `remindedAt` тоже — напоминание ушло
 * дарителю, а ехать на занятие теперь другому (приём переноса записи EJ).
 */
export async function transferBooking(
  tx: Prisma.TransactionClient,
  bookingId: string,
  fromUserId: string,
  toUserId: string,
): Promise<{ ok: true; ticketToken: string } | { ok: false; reason: TransferFail }> {
  const booking = await tx.classBooking.findUnique({
    where: { id: bookingId },
    select: { slotId: true, userId: true, status: true },
  });
  if (!booking || booking.userId !== fromUserId || booking.status !== "BOOKED") {
    return { ok: false, reason: "taken" };
  }

  // У получателя уже есть своя запись на это занятие — место одно, и `@@unique(slotId,
  // userId)` всё равно не дал бы двух. Отказ словом, а не упавшая транзакция.
  //
  // **Отменённая запись тоже держит дверь, и мы её не трогаем:** снести чужую строку ради
  // ключа значило бы стереть историю человека (у неё свои отзывы и свои посещения
  // абонемента), а правило проекта — платформа ничего не стирает (BC, BV, EY). Цена
  // названа словами на экране: однажды отменивший запись на это занятие подарка на него не
  // примет.
  const mine = await tx.classBooking.findUnique({
    where: { slotId_userId: { slotId: booking.slotId, userId: toUserId } },
    select: { id: true },
  });
  if (mine) return { ok: false, reason: "already_booked" };

  const token = generateTicketToken();
  const moved = await tx.classBooking.updateMany({
    where: { id: bookingId, userId: fromUserId, status: "BOOKED" },
    data: {
      userId: toUserId,
      ticketHash: hashTicketToken(token),
      nameSharedAt: null,
      remindedAt: null,
      manualRemindedAt: null,
    },
  });
  if (moved.count === 0) return { ok: false, reason: "taken" };
  return { ok: true, ticketToken: token };
}

/**
 * Абонемент: новый владелец и **поднятое поколение токена** — прежний скриншот карточки
 * гаснет, у нового владельца адрес снова постоянный (разбор HR).
 *
 * Потолок живых абонементов на человека тот же, что у активации (`MAX_HOLDER_ACTIVE`):
 * подарок не обходит ограничитель, который человек обойти не может (правило CO).
 */
export async function transferPass(
  tx: Prisma.TransactionClient,
  passId: string,
  fromUserId: string,
  toUserId: string,
): Promise<{ ok: true } | { ok: false; reason: TransferFail }> {
  const pass = await tx.pass.findUnique({
    where: { id: passId },
    select: { holderUserId: true, status: true, tokenGen: true },
  });
  if (!pass || pass.holderUserId !== fromUserId || pass.status !== "ACTIVE") {
    return { ok: false, reason: "taken" };
  }

  const holderActive = await tx.pass.count({ where: { holderUserId: toUserId, status: "ACTIVE" } });
  if (holderActive >= MAX_HOLDER_ACTIVE) return { ok: false, reason: "too_many" };

  const nextGen = pass.tokenGen + 1;
  const moved = await tx.pass.updateMany({
    where: { id: passId, holderUserId: fromUserId, status: "ACTIVE", tokenGen: pass.tokenGen },
    data: {
      holderUserId: toUserId,
      tokenGen: nextGen,
      tokenHash: hashPassToken(passTokenFor(passId, nextGen)),
    },
  });
  if (moved.count === 0) return { ok: false, reason: "taken" };
  return { ok: true };
}
