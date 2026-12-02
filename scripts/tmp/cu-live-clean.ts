/** Уборка живого прогона CU: всё, что завёл `cu-live-seed.ts`. */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const companies = await prisma.company.findMany({
    where: { displayName: "CU live студия" },
    select: { id: true, ownerUserId: true },
  });
  for (const c of companies) {
    await prisma.productOffer.deleteMany({ where: { companyId: c.id } });
    await prisma.company.delete({ where: { id: c.id } });
    if (c.ownerUserId) await prisma.user.delete({ where: { id: c.ownerUserId } }).catch(() => {});
  }
  const products = await prisma.product.deleteMany({ where: { slug: { startsWith: "culive-class-" } } });
  const users = await prisma.user.deleteMany({ where: { username: { startsWith: "culive_" } } });
  console.log(JSON.stringify({ companies: companies.length, products: products.count, users: users.count }));
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
