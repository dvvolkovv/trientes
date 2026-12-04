/**
 * Уборка за живым прогоном слайса DL: всё, что завёл `dl-live-seed.ts`, включая файлы
 * медиа и записи глав.
 *
 *   npx tsx scripts/dl-live-clean.ts
 */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "../src/lib/prisma";

const TAG = "dllive";
const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");

async function main() {
  const users = await prisma.user.findMany({ where: { username: { startsWith: TAG } }, select: { id: true } });
  const companies = await prisma.company.findMany({ where: { legalName: { startsWith: TAG } }, select: { id: true } });
  const companyIds = companies.map((c) => c.id);
  const userIds = users.map((u) => u.id);
  const products = await prisma.product.findMany({
    where: { OR: [{ slug: { startsWith: TAG } }, { createdByCompanyId: { in: companyIds } }] },
    select: { id: true },
  });
  const productIds = products.map((p) => p.id);

  await prisma.$transaction([
    prisma.productAudio.deleteMany({ where: { productId: { in: productIds } } }),
    prisma.merchantPromo.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.stockMovement.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.stockBalance.deleteMany({ where: { productId: { in: productIds } } }),
    prisma.productOffer.deleteMany({ where: { OR: [{ companyId: { in: companyIds } }, { productId: { in: productIds } }] } }),
    prisma.productEdit.deleteMany({ where: { OR: [{ productId: { in: productIds } }, { companyId: { in: companyIds } }] } }),
    prisma.product.deleteMany({ where: { id: { in: productIds } } }),
    prisma.warehouse.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.companyPoint.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.companyActionLog.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.companyMember.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.companyTeamRole.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.company.deleteMany({ where: { id: { in: companyIds } } }),
    prisma.session.deleteMany({ where: { userId: { in: userIds } } }),
    prisma.account.deleteMany({ where: { userId: { in: userIds } } }),
    prisma.user.deleteMany({ where: { id: { in: userIds } } }),
  ]);

  // Файлы медиа и озвучки: прогон писал их в корень этого предприятия.
  for (const id of companyIds) await rm(join(ROOT, id), { recursive: true, force: true });
  console.log("dl live data removed");
}

main().finally(() => prisma.$disconnect());
