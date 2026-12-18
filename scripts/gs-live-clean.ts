import { prisma } from "../src/lib/prisma";
async function main() {
  const users = await prisma.user.findMany({ where: { username: { startsWith: "gslive_" } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  await prisma.companyActionLog.deleteMany({ where: { company: { ownerUserId: { in: ids } } } });
  await prisma.company.deleteMany({ where: { ownerUserId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log("убрано записей:", ids.length);
  await prisma.$disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });
