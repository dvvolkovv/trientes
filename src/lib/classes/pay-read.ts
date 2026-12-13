/**
 * Чтение записи для оплаты (слайс FZ): одна выборка, которой пользуется дверь заказа.
 *
 * Своя, а не часть `readMyClasses`: там читается кабинет человека, здесь — ответ на один
 * вопрос «можно ли по этой записи завести счёт», и он обязан быть однозначным.
 */
import { prisma } from "@/lib/prisma";
import { isPaid } from "@/lib/classes/payment";

export type PayableBooking = {
  id: string;
  productId: string;
  companyId: string;
  amount: string;
  currency: string;
  ok: boolean;
};

/**
 * Запись глазами её хозяина. `null` — чужая или несуществующая: постороннему и
 * выдуманному номеру отвечаем одинаково (правило DH).
 */
export async function readPayableBooking(bookingId: string, userId: string): Promise<PayableBooking | null> {
  const row = await prisma.classBooking.findFirst({
    where: { id: bookingId, userId },
    select: {
      id: true,
      status: true,
      payMethod: true,
      paidAt: true,
      payAmount: true,
      payCurrency: true,
      slot: {
        select: {
          status: true,
          startsAt: true,
          companyId: true,
          productId: true,
          offer: { select: { price: true, currency: true, priceMode: true } },
        },
      },
    },
  });
  if (!row) return null;
  const snapshot = row.payAmount === null ? Number(row.slot.offer.price) : Number(row.payAmount);
  const currency = row.payCurrency ?? row.slot.offer.currency;
  // Платить можно по живой записи на непрошедшее занятие, пока она не оплачена и пока
  // способ — онлайн: наличные подтверждает человек у двери, абонемент — само списание.
  const ok =
    row.status === "BOOKED" &&
    row.slot.status === "SCHEDULED" &&
    row.payMethod === "ONLINE" &&
    !isPaid({ status: row.status, payMethod: row.payMethod, paidAt: row.paidAt }) &&
    row.slot.offer.priceMode !== "NEGOTIABLE" &&
    row.slot.offer.priceMode !== "ON_REQUEST" &&
    snapshot > 0;
  return {
    id: row.id,
    productId: row.slot.productId,
    companyId: row.slot.companyId,
    amount: snapshot.toFixed(2),
    currency,
    ok,
  };
}
