/**
 * Уборка живого прогона слайса DU. Снимает всё, что завёл `du-live-seed.ts`, плюс то,
 * что родил сам прогон: пакеты загрузки, паспорта, созданные из файла, предложения и
 * кадры.
 *
 *   npx tsx scripts/du-live-clean.ts
 *
 * Паспорта прогона узнаются приставкой `slug`, а созданные **файлом** — по предприятию,
 * которое их завело: имя им даёт строка файла, и приставки у них нет.
 */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "../src/lib/prisma";

const TAG = "dulive";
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
  const companyIds = companies.map((c) => c.id);

  const products = await prisma.product.findMany({
    where: {
      OR: [
        { slug: { startsWith: `${TAG}-` } },
        // Созданные загрузкой: приставки у них нет, зато есть завёдшее предприятие.
        ...(companyIds.length ? [{ createdByCompanyId: { in: companyIds } }] : []),
      ],
    },
    select: { id: true },
  });
  const productIds = products.map((p) => p.id);

  if (productIds.length) {
    await prisma.adminNotification.deleteMany({
      where: { kind: "PASSPORT_AI_REVIEW", subjectId: { in: productIds } },
    });
    await prisma.productAiCheck.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.productEdit.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.productOffer.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.stockMovement.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.stockBalance.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.productImportRow.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  }

  for (const c of companies) {
    await prisma.productImport.deleteMany({ where: { companyId: c.id } });
    await prisma.companyActionLog.deleteMany({ where: { companyId: c.id } });
    await prisma.productOffer.deleteMany({ where: { companyId: c.id } });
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
    await prisma.session.deleteMany({ where: { userId: u.id } });
    await prisma.account.deleteMany({ where: { userId: u.id } });
    await prisma.adminAuditLog.deleteMany({ where: { actorId: u.id } });
    await prisma.user.delete({ where: { id: u.id } }).catch((e) => console.error("user", u.id, e.message));
  }

  console.log(JSON.stringify({ users: users.length, companies: companies.length, products: productIds.length }));
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
