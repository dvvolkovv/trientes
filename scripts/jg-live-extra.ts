/**
 * Живой прогон JG поверх `jf-live-seed.ts`: сеанс массажа у владельца-мастера на завтра
 * 10:00 Вены и запись покупателя с билетом. Убирается `jf-live-clean.ts`.
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { hashTicketToken } from "@/lib/classes/ticket";

async function main() {
  const owner = await prisma.user.findFirstOrThrow({ where: { username: "jflive_owner" } });
  const buyer = await prisma.user.findFirstOrThrow({ where: { username: "jflive_buyer" } });
  const offer = await prisma.productOffer.findFirstOrThrow({ where: { product: { slug: "jflive-massage" } } });
  const point = await prisma.companyPoint.findFirstOrThrow({ where: { companyId: offer.companyId } });
  const start = new Date(Date.now() + 26 * 3600e3);
  start.setUTCMinutes(0, 0, 0);
  const slot = await prisma.classSlot.create({
    data: {
      offerId: offer.id, companyId: offer.companyId, productId: offer.productId,
      startsAt: start, endsAt: new Date(start.getTime() + 3600e3), timezone: "Europe/Vienna",
      capacity: 1, bookedSeats: 1, pointId: point.id, instructorUserId: owner.id, createdById: owner.id,
    },
  });
  const token = randomBytes(24).toString("base64url");
  await prisma.classBooking.create({
    data: { slotId: slot.id, userId: buyer.id, ticketHash: hashTicketToken(token), status: "BOOKED" },
  });
  console.log(JSON.stringify({ token, start: start.toISOString() }));
}

main().finally(() => prisma.$disconnect());
