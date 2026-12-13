/** Уборка за `gd-live-seed.ts`: ни одной строки прогона в базе остаться не должно. */
import { prisma } from "../src/lib/prisma";

const TAG = "gdlive";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: `${TAG}_` } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  await prisma.company.deleteMany({ where: { legalName: { startsWith: "GD live" } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log(JSON.stringify({ removedUsers: ids.length }));
}

main().finally(() => prisma.$disconnect());
