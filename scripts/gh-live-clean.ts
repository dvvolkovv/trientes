/** Уборка живого прогона слайса GH. */
import { prisma } from "../src/lib/prisma";

const TAG = "ghlive";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: TAG } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: TAG } },
    select: { id: true },
  });
  for (const c of companies) await prisma.company.delete({ where: { id: c.id } }).catch(() => {});
  for (const id of ids) await prisma.user.delete({ where: { id } }).catch(() => {});
  console.log(JSON.stringify({ removedUsers: ids.length, removedCompanies: companies.length }));
}

main().finally(() => prisma.$disconnect());
