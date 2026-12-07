/** Уборка живого прогона EM: всё посеянное снимается. */
import { prisma } from "../src/lib/prisma";

async function main() {
  const users = await prisma.user.findMany({ where: { username: { startsWith: "emlive_" } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  const companies = await prisma.company.findMany({ where: { ownerUserId: { in: ids } }, select: { id: true } });
  const companyIds = companies.map((c) => c.id);

  await prisma.productReview.deleteMany({ where: { OR: [{ userId: { in: ids } }, { companyId: { in: companyIds } }] } });
  await prisma.stockMovement.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.product.deleteMany({ where: { slug: { startsWith: "emlive-" } } });
  await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
  await prisma.session.deleteMany({ where: { userId: { in: ids } } });
  await prisma.adminAuditLog.deleteMany({ where: { actorId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log(JSON.stringify({ users: ids.length, companies: companyIds.length }));
}

main().finally(() => prisma.$disconnect());
