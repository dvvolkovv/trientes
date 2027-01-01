/** Уборка живого прогона слайса LF. */
import { prisma } from "../src/lib/prisma";
async function main() {
  const r = await prisma.user.deleteMany({ where: { username: { startsWith: "lflive_" } } });
  await prisma.loginAttempt.deleteMany({ where: { identifier: "__passkey__", createdAt: { gte: new Date(Date.now() - 86400e3) } } });
  console.log("removed users", r.count);
  await prisma.$disconnect();
}
main();
