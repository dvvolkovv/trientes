/** Уборка живого прогона слайса IO. */
import { prisma } from "../src/lib/prisma";

async function main() {
  const r = await prisma.user.deleteMany({ where: { username: { startsWith: "iolive_" } } });
  console.log(`deleted users: ${r.count}`);
}

main().finally(() => prisma.$disconnect());
