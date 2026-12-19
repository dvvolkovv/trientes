/** Уборка живого прогона слайса HJ: всё, что завёл `hj-live-seed.ts`. */
import { prisma } from "../src/lib/prisma";

const TAG = "hjlive";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: `${TAG}_` } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: TAG } },
    select: { id: true },
  });
  const coIds = companies.map((c) => c.id);

  await prisma.merchantApiKey.deleteMany({ where: { companyId: { in: coIds } } });
  await prisma.companyCryptoOperation.deleteMany({ where: { companyId: { in: coIds } } });
  await prisma.companyEvent.deleteMany({ where: { companyId: { in: coIds } } });
  await prisma.supplyOrder.deleteMany({ where: { companyId: { in: coIds } } });
  await prisma.supplier.deleteMany({ where: { companyId: { in: coIds } } });
  await prisma.sale.deleteMany({ where: { companyId: { in: coIds } } });
  await prisma.productOffer.deleteMany({ where: { companyId: { in: coIds } } });
  await prisma.stockMovement.deleteMany({ where: { companyId: { in: coIds } } });
  await prisma.productLot.deleteMany({ where: { companyId: { in: coIds } } });
  await prisma.product.deleteMany({ where: { slug: { startsWith: `${TAG}-` } } });
  await prisma.company.deleteMany({ where: { id: { in: coIds } } });
  await prisma.session.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });

  console.log(JSON.stringify({ users: ids.length, companies: coIds.length }, null, 2));
}

main().finally(() => prisma.$disconnect());
