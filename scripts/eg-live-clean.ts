/** Уборка живого прогона слайса EG: сносит всё, что завёл `ef-live-seed.ts`. */
import { prisma } from "../src/lib/prisma";

const TAG = "eglive";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: `${TAG}_` } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: `${TAG} ` } },
    select: { id: true },
  });
  const companyIds = companies.map((c) => c.id);
  const products = await prisma.product.findMany({
    where: { slug: { startsWith: `${TAG}-` } },
    select: { id: true },
  });
  const productIds = products.map((p) => p.id);

  await prisma.sellerAccessRequest.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.companyDealer.deleteMany({ where: { ownerCompanyId: { in: companyIds } } });
  await prisma.productOffer.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.productEdit.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  await prisma.companyActionLog.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
  await prisma.session.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log(JSON.stringify({ users: ids.length, companies: companyIds.length, products: productIds.length }));
}

main().finally(() => prisma.$disconnect());
