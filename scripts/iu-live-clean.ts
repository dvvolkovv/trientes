import { prisma } from "../src/lib/prisma";
async function main() {
  const companies = await prisma.company.findMany({ where: { displayName: { startsWith: "iulive" } }, select: { id: true } });
  for (const c of companies) {
    await prisma.sale.deleteMany({ where: { companyId: c.id } });
    await prisma.company.delete({ where: { id: c.id } });
  }
  await prisma.product.deleteMany({ where: { name: { startsWith: "iulive" } } });
  const users = await prisma.user.deleteMany({ where: { username: { startsWith: "iulive_" } } });
  console.log({ companies: companies.length, users: users.count });
}
main().finally(() => prisma.$disconnect());
