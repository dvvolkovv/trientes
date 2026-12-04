/**
 * Подтверждённая покупка — право на отзыв (слайс DM, § 2.1).
 *
 * Фактов три, и все уже лежат в базе: привязанный чек кассы (CK), запись на занятие
 * (DI) и активированный абонемент (DJ). Четвёртого способа «я правда купил» нет и быть
 * не должно — иначе дверь открывается словом, а не фактом.
 *
 * Отзыв привязан к покупке **у продавца**, поэтому функция отдаёт не «да/нет», а список
 * предприятий: человек мог купить один и тот же чай у двоих, и у каждого своя оценка.
 */
import { prisma } from "@/lib/prisma";
import type { ReviewProofKey } from "@/lib/reviews/rules";

export type PurchaseFact = {
  companyId: string;
  companyName: string;
  proof: ReviewProofKey;
  purchasedAt: Date;
  saleId: string | null;
  bookingId: string | null;
  passId: string | null;
};

/**
 * Покупки этого человека по этой позиции. Отменённое покупкой не считается: отменённый
 * чек — это возврат до того, как вещь осталась у человека, а снятая запись — занятие,
 * которого не было. Уже написанный отзыв последующая отмена не гасит (§ 2.1): там
 * решает снимок в строке, а не этот запрос.
 */
export async function purchasesOf(userId: string, productId: string): Promise<PurchaseFact[]> {
  const [sales, bookings, passes] = await Promise.all([
    prisma.sale.findMany({
      where: {
        buyerUserId: userId,
        status: "COMPLETED",
        lines: { some: { productId } },
      },
      select: { id: true, companyId: true, createdAt: true, company: { select: { displayName: true } } },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
    prisma.classBooking.findMany({
      where: {
        userId,
        status: { in: ["BOOKED", "ATTENDED", "NO_SHOW"] },
        slot: { productId },
      },
      select: {
        id: true,
        createdAt: true,
        slot: { select: { companyId: true, startsAt: true, company: { select: { displayName: true } } } },
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
    prisma.pass.findMany({
      where: { holderUserId: userId, productId, activatedAt: { not: null }, status: { not: "CANCELLED" } },
      select: {
        id: true,
        companyId: true,
        activatedAt: true,
        company: { select: { displayName: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
  ]);

  const out = new Map<string, PurchaseFact>();
  const put = (fact: PurchaseFact) => {
    const prev = out.get(fact.companyId);
    // Самая свежая покупка у этого продавца: снимок в отзыве должен называть ту, по
    // которой человек пишет, а пишет он по последнему впечатлению.
    if (!prev || prev.purchasedAt.getTime() < fact.purchasedAt.getTime()) out.set(fact.companyId, fact);
  };
  for (const s of sales) {
    put({
      companyId: s.companyId,
      companyName: s.company.displayName,
      proof: "SALE",
      purchasedAt: s.createdAt,
      saleId: s.id,
      bookingId: null,
      passId: null,
    });
  }
  for (const b of bookings) {
    put({
      companyId: b.slot.companyId,
      companyName: b.slot.company.displayName,
      proof: "BOOKING",
      // Покупка — это занятие, а не нажатие кнопки: отзыв о занятии, которое ещё не
      // началось, впечатлением не является, и дату мы берём у слота.
      purchasedAt: b.slot.startsAt,
      saleId: null,
      bookingId: b.id,
      passId: null,
    });
  }
  for (const p of passes) {
    put({
      companyId: p.companyId,
      companyName: p.company.displayName,
      proof: "PASS",
      purchasedAt: p.activatedAt ?? new Date(0),
      saleId: null,
      bookingId: null,
      passId: p.id,
    });
  }
  return [...out.values()].sort((a, b) => b.purchasedAt.getTime() - a.purchasedAt.getTime());
}

/**
 * Можно ли писать отзыв **сейчас**: занятие, до которого ещё два дня, покупкой считается
 * (место занято и оплачено), но впечатления о нём нет. Поэтому запись даёт право только
 * после начала слота — ровно так, как ТЗ описывает сценарий: «после занятия оставляет
 * отзыв».
 */
export function ripe(fact: PurchaseFact, now: Date = new Date()): boolean {
  if (fact.proof !== "BOOKING") return true;
  return fact.purchasedAt.getTime() <= now.getTime();
}
