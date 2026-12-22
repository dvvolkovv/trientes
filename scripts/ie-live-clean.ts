import { prisma } from "@/lib/prisma";

const TAG = "ielive";

async function main() {
  const users = await prisma.user.findMany({ where: { username: { startsWith: TAG } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  const companies = await prisma.company.findMany({ where: { displayName: { startsWith: TAG } }, select: { id: true } });
  const cids = companies.map((c) => c.id);
  await prisma.sale.deleteMany({ where: { companyId: { in: cids } } });
  await prisma.cashbackRule.deleteMany({ where: { companyId: { in: cids } } });
  await prisma.company.deleteMany({ where: { id: { in: cids } } });
  await prisma.adminAuditLog.deleteMany({ where: { actorId: { in: ids } } });
  await prisma.session.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log(JSON.stringify({ users: ids.length, companies: cids.length }));
}

main().finally(() => prisma.$disconnect());
