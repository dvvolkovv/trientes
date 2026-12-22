/** Уборка живого прогона слайса IE. */
import { prisma } from "../src/lib/prisma";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: "ielive_" } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: "IE Help" } },
    select: { id: true },
  });
  for (const c of companies) await prisma.company.delete({ where: { id: c.id } });
  for (const id of ids) await prisma.user.delete({ where: { id } });
  console.log(JSON.stringify({ users: ids.length, companies: companies.length }));
}

main().finally(() => prisma.$disconnect());
