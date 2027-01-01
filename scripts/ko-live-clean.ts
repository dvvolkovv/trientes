import { prisma } from "@/lib/prisma";
const TAG = "kolive";
async function main() {
  const users = await prisma.user.findMany({ where: { username: { startsWith: TAG } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  await prisma.adminAuditLog.deleteMany({ where: { actorId: { in: ids } } });
  await prisma.session.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log(JSON.stringify({ users: ids.length }));
}
main().finally(() => prisma.$disconnect());
