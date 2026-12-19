/** Уборка посева HK. */
import { prisma } from "../src/lib/prisma";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: "hklive_" } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  const companies = await prisma.company.findMany({
    where: { legalName: "HK live GmbH" },
    select: { id: true },
  });
  for (const c of companies) await prisma.company.delete({ where: { id: c.id } });
  for (const id of ids) await prisma.user.delete({ where: { id } });
  // Профиль страны прогона убираем: живых профилей в проде ноль (решение HA).
  await prisma.countryProfile.deleteMany({ where: { country: "AT" } });
  console.log(JSON.stringify({ users: ids.length, companies: companies.length }));
}

main().finally(() => prisma.$disconnect());
