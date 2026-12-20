/**
 * Уборка живого прогона слайса HO. Снимает временные записи, предприятие и паспорт —
 * живых данных прода не трогает.
 */
import { prisma } from "../src/lib/prisma";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: "holive_" } },
    select: { id: true, username: true },
  });
  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: "HO live" } },
    select: { id: true },
  });

  for (const c of companies) await prisma.company.delete({ where: { id: c.id } });
  for (const u of users) await prisma.user.delete({ where: { id: u.id } });

  const products = await prisma.product.findMany({
    where: { name: { startsWith: "HO live" } },
    select: { id: true },
  });
  for (const p of products) await prisma.product.delete({ where: { id: p.id } });

  console.log(
    JSON.stringify({ users: users.map((u) => u.username), companies: companies.length, products: products.length }),
  );
}

main().finally(() => prisma.$disconnect());
