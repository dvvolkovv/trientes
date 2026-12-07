/** Уборка живого прогона слайса EJ: всё, что завёл `ej-live-seed.ts`. */
import { prisma } from "../src/lib/prisma";

const TAG = "ejlive";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: `${TAG}_` } },
    select: { id: true },
  });
  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: TAG } },
    select: { id: true },
  });
  const companyIds = companies.map((c) => c.id);
  const products = await prisma.product.findMany({
    where: { slug: { startsWith: `${TAG}-` } },
    select: { id: true },
  });
  const productIds = products.map((p) => p.id);

  await prisma.classBooking.deleteMany({ where: { slot: { productId: { in: productIds } } } });
  await prisma.classWaitlist.deleteMany({ where: { slot: { productId: { in: productIds } } } });
  await prisma.classSlot.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.offerCountryTerms.deleteMany({ where: { offer: { productId: { in: productIds } } } });
  await prisma.productOffer.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.productEdit.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.stockMovement.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.stockBalance.deleteMany({ where: { warehouse: { companyId: { in: companyIds } } } });
  await prisma.warehouse.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  await prisma.companyActionLog.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.companyPoint.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.companyMember.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.complianceCase.deleteMany({ where: { subjectId: { in: [...companyIds, ...productIds] } } });
  await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
  await prisma.session.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
  await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });

  console.log(JSON.stringify({ users: users.length, companies: companyIds.length, products: productIds.length }));
}

main().finally(() => prisma.$disconnect());
