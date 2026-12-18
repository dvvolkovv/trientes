/** Уборка живого прогона слайса GY. */
import { prisma } from "../src/lib/prisma";

const TAG = "gylive";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: `${TAG}_` } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);

  const tickets = await prisma.supportTicket.findMany({
    where: { OR: [{ userId: { in: ids } }, { company: { legalName: { startsWith: TAG } } }] },
    select: { id: true },
  });
  const ticketIds = tickets.map((t) => t.id);
  if (ticketIds.length > 0) {
    await prisma.complianceCase.deleteMany({
      where: { subjectType: "SUPPORT", subjectId: { in: ticketIds } },
    });
    await prisma.supportTicket.deleteMany({ where: { id: { in: ticketIds } } });
  }

  // Звонки сотрудникам по этим делам: у `AdminNotification` нет каскада от дела.
  await prisma.adminNotification.deleteMany({ where: { userId: { in: ids } } });
  await prisma.company.deleteMany({ where: { legalName: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log(JSON.stringify({ users: ids.length, tickets: ticketIds.length }));
}

main().finally(() => prisma.$disconnect());
