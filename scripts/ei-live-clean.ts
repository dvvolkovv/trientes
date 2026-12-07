/** Уборка живого прогона EI: всё, что завёл `ei-live-seed.ts`. */
import { prisma } from "../src/lib/prisma";

const TAG = "eilive";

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

  await prisma.saleLine.deleteMany({ where: { sale: { companyId: { in: companyIds } } } });
  await prisma.sale.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.stockMovement.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.stockBalance.deleteMany({ where: { warehouse: { companyId: { in: companyIds } } } });
  await prisma.warehouse.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.companyPoint.deleteMany({ where: { companyId: { in: companyIds } } });
  // Условия по странам уходят каскадом вместе с предложением, но снимаем явно: уборка
  // должна читаться как список того, что прогон завёл.
  await prisma.offerCountryTerms.deleteMany({ where: { offer: { companyId: { in: companyIds } } } });
  await prisma.productOffer.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.product.deleteMany({ where: { slug: { startsWith: `${TAG}-` } } });
  await prisma.companyActionLog.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.adminAuditLog.deleteMany({ where: { actorId: { in: ids } } });
  await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log(JSON.stringify({ users: ids.length, companies: companyIds.length }));
}

main().finally(() => prisma.$disconnect());
