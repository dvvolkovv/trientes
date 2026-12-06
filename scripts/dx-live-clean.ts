/**
 * Уборка живого прогона слайса DX. Снимает всё, что завёл `dx-live-seed.ts`, и то, что
 * родил сам прогон: паспорта, предложения, загруженные кадры и **рубрики, заведённые
 * прогоном** (их ключ начинается с приставки прогона — посев платформы остаётся).
 *
 *   npx tsx scripts/dx-live-clean.ts
 */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "../src/lib/prisma";

const TAG = "dxlive";
const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");

async function main() {
  const users = await prisma.user.findMany({ where: { username: { startsWith: `${TAG}_` } }, select: { id: true } });
  const companies = await prisma.company.findMany({ where: { legalName: { startsWith: `${TAG} ` } }, select: { id: true } });
  const products = await prisma.product.findMany({ where: { slug: { startsWith: `${TAG}-` } }, select: { id: true } });

  if (products.length) {
    const ids = products.map((p) => p.id);
    await prisma.productAiCheck.deleteMany({ where: { productId: { in: ids } } });
    await prisma.productEdit.deleteMany({ where: { productId: { in: ids } } });
    await prisma.productOffer.deleteMany({ where: { productId: { in: ids } } });
    await prisma.stockMovement.deleteMany({ where: { productId: { in: ids } } });
    await prisma.stockBalance.deleteMany({ where: { productId: { in: ids } } });
    await prisma.classSlot.deleteMany({ where: { productId: { in: ids } } });
    await prisma.product.deleteMany({ where: { id: { in: ids } } });
  }

  for (const c of companies) {
    await prisma.companyActionLog.deleteMany({ where: { companyId: c.id } });
    await prisma.warehouse.deleteMany({ where: { companyId: c.id } });
    await prisma.companyPoint.deleteMany({ where: { companyId: c.id } });
    await prisma.companyMember.deleteMany({ where: { companyId: c.id } });
    await prisma.company.deleteMany({ where: { id: c.id } });
    await rm(join(ROOT, c.id), { recursive: true, force: true });
  }

  // Рубрики прогона: сперва стили, потом направления — у родителя стоит RESTRICT.
  const mine = await prisma.rubric.findMany({ where: { slug: { startsWith: `${TAG}-` } }, select: { id: true, level: true } });
  for (const level of ["STYLE", "DIRECTION", "SECTION"] as const) {
    const ids = mine.filter((r) => r.level === level).map((r) => r.id);
    if (ids.length) {
      await prisma.product.updateMany({ where: { rubricId: { in: ids } }, data: { rubricId: null } });
      await prisma.rubric.deleteMany({ where: { id: { in: ids } } });
    }
  }

  for (const u of users) {
    await prisma.adminAuditLog.deleteMany({ where: { actorId: u.id } });
    await prisma.staffGrant.deleteMany({ where: { userId: u.id } });
    await prisma.staffMfa.deleteMany({ where: { userId: u.id } });
    await prisma.staffMember.deleteMany({ where: { userId: u.id } });
    await prisma.session.deleteMany({ where: { userId: u.id } });
    await prisma.account.deleteMany({ where: { userId: u.id } });
    await prisma.user.deleteMany({ where: { id: u.id } });
  }

  console.log(
    `dx-live cleaned: users ${users.length}, companies ${companies.length}, products ${products.length}, rubrics ${mine.length}`,
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
