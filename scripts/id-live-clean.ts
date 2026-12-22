/** Уборка живого прогона слайса ID: всё посеянное уходит каскадом. */
import { prisma } from "../src/lib/prisma";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: "idlive_" } },
    select: { id: true, username: true },
  });
  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: "idlive" } },
    select: { id: true },
  });
  for (const c of companies) await prisma.company.delete({ where: { id: c.id } }).catch(() => {});
  for (const u of users) await prisma.user.delete({ where: { id: u.id } }).catch(() => {});
  console.log(JSON.stringify({ removedUsers: users.map((u) => u.username), removedCompanies: companies.length }));
  await prisma.$disconnect();
}

main();
