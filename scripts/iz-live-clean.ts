/** Уборка живого прогона слайса IZ. */
import { prisma } from "../src/lib/prisma";

async function main() {
  const users = await prisma.user.findMany({ where: { username: { startsWith: "izlive_" } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  const changes = await prisma.payoutChange.findMany({ where: { userId: { in: ids } }, select: { id: true } });
  const cases = await prisma.complianceCase.findMany({ where: { subjectType: "PAYOUT_CHANGE", subjectId: { in: changes.map((c) => c.id) } }, select: { id: true } });
  await prisma.adminNotification.deleteMany({ where: { caseId: { in: cases.map((c) => c.id) } } });
  await prisma.complianceCase.deleteMany({ where: { id: { in: cases.map((c) => c.id) } } });
  await prisma.adminAuditLog.deleteMany({ where: { OR: [{ actorId: { in: ids } }, { targetType: "PayoutChange", targetId: { in: changes.map((c) => c.id) } }] } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log("убрано: людей", ids.length, "просьб", changes.length, "дел", cases.length);
}

main().finally(() => prisma.$disconnect());
