/** Уборка живого прогона слайса JH. */
import { prisma } from "../src/lib/prisma";
async function main() {
  const users = await prisma.user.findMany({ where: { username: { startsWith: "jhlive_" } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  await prisma.company.deleteMany({ where: { ownerUserId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log("removed", ids.length);
}
main().finally(() => prisma.$disconnect());
