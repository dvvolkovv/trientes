/**
 * Уборка живого прогона слайса DV. Снимает всё, что завёл `dv-live-seed.ts`, плюс то,
 * что родил сам прогон: строки проверок, звонки модераторам и загруженные кадры.
 *
 *   npx tsx scripts/dv-live-clean.ts
 *
 * Звонки снимаются **по виду и предмету**, а не по автору: прогон DN оставил после себя
 * сообщения живым сотрудникам платформы, и уборка должна убирать и их строки.
 */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "../src/lib/prisma";

const TAG = "dvlive";
const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: `${TAG}_` } },
    select: { id: true },
  });
  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: `${TAG} ` } },
    select: { id: true },
  });
  const products = await prisma.product.findMany({
    where: { slug: { startsWith: `${TAG}-` } },
    select: { id: true },
  });

  // Звонки об этих паспортах — у живых сотрудников платформы тоже.
  if (products.length) {
    // Варианты заводит сам прогон: их `slug` начинается с имени модели, но на всякий
    // случай добираем по `parentId` — вариант без своей приставки иначе остался бы.
    const ids = products.map((p) => p.id);
    const variants = await prisma.product.findMany({ where: { parentId: { in: ids } }, select: { id: true } });
    products.push(...variants.filter((v) => !ids.includes(v.id)));
  }
  if (products.length) {
    await prisma.adminNotification.deleteMany({
      where: { kind: "PASSPORT_AI_REVIEW", subjectId: { in: products.map((p) => p.id) } },
    });
    // Отзывы партии и подтверждения проверок (слайс DV): каскадом от паспорта уйдут
    // сами, но снимаем явно — чтобы уборка не зависела от порядка удаления.
    await prisma.productRecall.deleteMany({ where: { productId: { in: products.map((p) => p.id) } } });
    await prisma.saleLine.deleteMany({ where: { productId: { in: products.map((p) => p.id) } } });
    await prisma.productAiCheck.deleteMany({ where: { productId: { in: products.map((p) => p.id) } } });
    await prisma.productEdit.deleteMany({ where: { productId: { in: products.map((p) => p.id) } } });
    await prisma.productOffer.deleteMany({ where: { productId: { in: products.map((p) => p.id) } } });
    await prisma.stockMovement.deleteMany({ where: { productId: { in: products.map((p) => p.id) } } });
    await prisma.stockBalance.deleteMany({ where: { productId: { in: products.map((p) => p.id) } } });
    await prisma.product.deleteMany({ where: { id: { in: products.map((p) => p.id) } } });
  }

  for (const c of companies) {
    await prisma.companyActionLog.deleteMany({ where: { companyId: c.id } });
    await prisma.saleLine.deleteMany({ where: { sale: { companyId: c.id } } });
    await prisma.sale.deleteMany({ where: { companyId: c.id } });
    await prisma.stockMovement.deleteMany({ where: { companyId: c.id } });
    await prisma.stockBalance.deleteMany({ where: { warehouse: { companyId: c.id } } });
    await prisma.warehouse.deleteMany({ where: { companyId: c.id } });
    await prisma.companyPoint.deleteMany({ where: { companyId: c.id } });
    await prisma.companyMember.deleteMany({ where: { companyId: c.id } });
    await prisma.companyTeamRole.deleteMany({ where: { companyId: c.id } });
    await prisma.complianceCase.deleteMany({ where: { subjectId: c.id } });
    await prisma.company.delete({ where: { id: c.id } }).catch(() => {});
    await rm(join(ROOT, c.id), { recursive: true, force: true });
  }

  for (const u of users) {
    await prisma.adminNotification.deleteMany({ where: { userId: u.id } });
    await prisma.staffGrant.deleteMany({ where: { userId: u.id } });
    await prisma.staffMfa.deleteMany({ where: { userId: u.id } });
    await prisma.staffMember.deleteMany({ where: { userId: u.id } });
    await prisma.session.deleteMany({ where: { userId: u.id } });
    await prisma.account.deleteMany({ where: { userId: u.id } });
    await prisma.adminAuditLog.deleteMany({ where: { actorId: u.id } });
    await prisma.user.delete({ where: { id: u.id } }).catch((e) => console.error("user", u.id, e.message));
  }

  console.log(JSON.stringify({ users: users.length, companies: companies.length, products: products.length }));
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
