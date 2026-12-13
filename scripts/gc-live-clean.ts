/** Уборка за живым прогоном GC. */
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: "gclive_" } },
    select: { id: true, username: true },
  });
  const ids = users.map((u) => u.id);
  const companies = await prisma.company.findMany({
    where: { ownerUserId: { in: ids } },
    select: { id: true },
  });
  for (const c of companies) await prisma.company.delete({ where: { id: c.id } });
  for (const id of ids) await prisma.user.delete({ where: { id } });
  console.log(JSON.stringify({ removedUsers: users.map((u) => u.username), removedCompanies: companies.length }));
}
main().finally(() => prisma.$disconnect());
