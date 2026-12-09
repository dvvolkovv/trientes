/**
 * Уборка живого прогона слайса FB. Удаляет только своё: записи, предприятие, паспорта и
 * три временных страновых профиля (их в базе до прогона не было — проверено запросом).
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { prisma } from "../src/lib/prisma";

const TAG = "fblive";

async function main() {
  const products = await prisma.product.findMany({
    where: { slug: { startsWith: `${TAG}-` } },
    select: { id: true, slug: true },
  });
  for (const p of products) {
    await prisma.stockBalance.deleteMany({ where: { productId: p.id } });
    await prisma.stockMovement.deleteMany({ where: { productId: p.id } });
    await prisma.productOffer.deleteMany({ where: { productId: p.id } });
    await prisma.productEdit.deleteMany({ where: { productId: p.id } });
    await prisma.product.delete({ where: { id: p.id } });
  }

  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: `${TAG} ` } },
    select: { id: true },
  });
  for (const c of companies) {
    await prisma.warehouse.deleteMany({ where: { companyId: c.id } });
    await prisma.companyPoint.deleteMany({ where: { companyId: c.id } });
    await prisma.companyActionLog.deleteMany({ where: { companyId: c.id } });
    await prisma.companyMember.deleteMany({ where: { companyId: c.id } });
    await prisma.complianceCase.deleteMany({ where: { subjectId: c.id } });
    await prisma.company.delete({ where: { id: c.id } });
  }

  // Кадр посева — наш файл в корне выдачи, и его тоже надо убрать за собой.
  try {
    rmSync(join(process.env.PRODUCT_MEDIA_ROOT ?? "/var/www/trientes-uploads/products", "seed"), { recursive: true, force: true });
  } catch {
    // Нет каталога — нечего убирать.
  }

  await prisma.countryProfile.deleteMany({ where: { note: { startsWith: "Временный профиль живого прогона FB" } } });
  await prisma.session.deleteMany({ where: { user: { username: { startsWith: `${TAG}_` } } } });
  const users = await prisma.user.deleteMany({ where: { username: { startsWith: `${TAG}_` } } });

  console.log(JSON.stringify({ products: products.length, companies: companies.length, users: users.count }, null, 2));
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
