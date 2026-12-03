/**
 * Живой прогон DI: сдвинуть одно занятие в прошлое, чтобы проверить отметку прихода.
 * Само занятие в прошлом поставить нельзя (правило `expandSeries`), а отметка идёт
 * настоящим действием — сдвигается только время начала.
 */
import { prisma } from "../src/lib/prisma";

async function main() {
  const slot = await prisma.classSlot.findFirst({
    where: {
      company: { legalName: { startsWith: "dilive" } },
      status: "SCHEDULED",
      bookings: { some: { status: "BOOKED" } },
    },
    orderBy: { startsAt: "asc" },
    select: { id: true, startsAt: true, endsAt: true, bookings: { select: { id: true, status: true } } },
  });
  if (!slot) throw new Error("нет слота");
  const back = 30 * 60_000;
  await prisma.classSlot.update({
    where: { id: slot.id },
    data: { startsAt: new Date(Date.now() - back), endsAt: new Date(Date.now() - back + 3600_000) },
  });
  console.log(JSON.stringify({ slot: slot.id, bookings: slot.bookings }));
  await prisma.$disconnect();
}

main();
