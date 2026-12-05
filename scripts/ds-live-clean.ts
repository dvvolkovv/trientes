/**
 * Уборка живого прогона слайса DS. Снимает всё, что завёл `ds-live-seed.ts`, включая
 * загруженные файлы: прогон обязан не оставлять следов в проде.
 */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "../src/lib/prisma";

const TAG = "dslive";
const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");

async function main() {
  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: TAG } },
    select: { id: true },
  });
  const products = await prisma.product.findMany({
    where: { slug: { startsWith: TAG } },
    select: { id: true },
  });
  const users = await prisma.user.findMany({
    where: { username: { startsWith: `${TAG}_` } },
    select: { id: true },
  });

  await prisma.classBooking.deleteMany({ where: { slot: { productId: { in: products.map((p) => p.id) } } } });
  await prisma.classSlot.deleteMany({ where: { productId: { in: products.map((p) => p.id) } } });
  await prisma.stockBalance.deleteMany({ where: { productId: { in: products.map((p) => p.id) } } });
  await prisma.productEdit.deleteMany({ where: { productId: { in: products.map((p) => p.id) } } });
  await prisma.productOffer.deleteMany({ where: { productId: { in: products.map((p) => p.id) } } });
  await prisma.product.deleteMany({ where: { id: { in: products.map((p) => p.id) } } });

  for (const c of companies) {
    await prisma.warehouse.deleteMany({ where: { companyId: c.id } });
    await prisma.companyPoint.deleteMany({ where: { companyId: c.id } });
    await prisma.companyActionLog.deleteMany({ where: { companyId: c.id } });
    await prisma.companyMember.deleteMany({ where: { companyId: c.id } });
    await prisma.complianceCase.deleteMany({ where: { subjectId: c.id } });
    await prisma.company.delete({ where: { id: c.id } });
    await rm(join(ROOT, c.id), { recursive: true, force: true });
  }

  for (const u of users) await prisma.user.delete({ where: { id: u.id } });

  console.log(JSON.stringify({ companies: companies.length, products: products.length, users: users.length }));
}

main().finally(() => prisma.$disconnect());
