/** Уборка посева HL. */
import { prisma } from "../src/lib/prisma";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: "hllive_" } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  const companies = await prisma.company.findMany({ where: { legalName: "HL live GmbH" }, select: { id: true } });
  for (const c of companies) await prisma.company.delete({ where: { id: c.id } });
  const products = await prisma.product.findMany({ where: { name: "HL live хатха-йога" }, select: { id: true } });
  for (const p of products) await prisma.product.delete({ where: { id: p.id } });
  for (const id of ids) await prisma.user.delete({ where: { id } });
  console.log(JSON.stringify({ users: ids.length, companies: companies.length, products: products.length }));
}

main().finally(() => prisma.$disconnect());
