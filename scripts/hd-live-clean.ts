/** Уборка живого прогона HD. */
import { prisma } from "../src/lib/prisma";

async function main() {
  const companies = await prisma.company.findMany({ where: { legalName: { startsWith: "hdlive" } }, select: { id: true } });
  for (const c of companies.map((x) => x.id)) {
    await prisma.$executeRawUnsafe(`DELETE FROM "Company" WHERE id = $1`, c);
  }
  const users = await prisma.user.findMany({ where: { username: { startsWith: "hdlive_" } }, select: { id: true } });
  for (const u of users.map((x) => x.id)) await prisma.$executeRawUnsafe(`DELETE FROM "User" WHERE id = $1`, u);
  await prisma.product.deleteMany({ where: { slug: { startsWith: "hdlive-" } } });
  console.log(JSON.stringify({ companies: companies.length, users: users.length }));
}

main().finally(() => prisma.$disconnect());
