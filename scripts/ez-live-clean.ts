/** Уборка живого прогона слайса EZ. Живые записи не трогаем — прогон шёл на своём. */
import { prisma } from "../src/lib/prisma";

const TAG = "ezlive";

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
  const coIds = companies.map((c) => c.id);
  const products = await prisma.product.findMany({
    where: { slug: { startsWith: `${TAG}-` } },
    select: { id: true },
  });
  const prodIds = products.map((p) => p.id);

  // Звонки сотрудникам платформы, которые мог поднять прогон (след живого прогона DN).
  await prisma.adminNotification.deleteMany({
    where: { kind: { in: ["PRODUCT_REPORTED"] }, subjectId: { in: prodIds } },
  });
  await prisma.productRecall.deleteMany({ where: { productId: { in: prodIds } } });
  await prisma.sale.deleteMany({ where: { companyId: { in: coIds } } });
  await prisma.stockMovement.deleteMany({ where: { companyId: { in: coIds } } });
  await prisma.stockBalance.deleteMany({ where: { productId: { in: prodIds } } });
  await prisma.productLot.deleteMany({ where: { productId: { in: prodIds } } });
  await prisma.product.deleteMany({ where: { id: { in: prodIds } } });
  await prisma.company.deleteMany({ where: { id: { in: coIds } } });
  await prisma.session.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log(JSON.stringify({ users: ids.length, companies: coIds.length, products: prodIds.length }));
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
