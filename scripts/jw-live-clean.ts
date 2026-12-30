/** Уборка живого прогона слайса JW. */
import { prisma } from "../src/lib/prisma";

async function main() {
  await prisma.adminAuditLog.deleteMany({ where: { actor: { username: { startsWith: "jwlive_" } } } });
  const n = await prisma.user.deleteMany({ where: { username: { startsWith: "jwlive_" } } });
  console.log("clean", n.count);
}
main().finally(() => prisma.$disconnect());
