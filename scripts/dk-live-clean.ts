/**
 * Уборка за живым прогоном слайса DK: всё, что завёл `dk-live-seed.ts`.
 *
 *   npx tsx scripts/dk-live-clean.ts
 */
import { prisma } from "../src/lib/prisma";

const TAG = "dklive";

async function main() {
  const users = await prisma.user.findMany({ where: { username: { startsWith: TAG } }, select: { id: true } });
  const companies = await prisma.company.findMany({ where: { legalName: { startsWith: TAG } }, select: { id: true } });
  const companyIds = companies.map((c) => c.id);
  const userIds = users.map((u) => u.id);
  // Паспорта: и посеянные, и заведённые самим прогоном через мастер.
  const products = await prisma.product.findMany({
    where: { OR: [{ slug: { startsWith: TAG } }, { createdByCompanyId: { in: companyIds } }] },
    select: { id: true },
  });
  const productIds = products.map((p) => p.id);

  await prisma.$transaction([
    prisma.stockMovement.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.stockBalance.deleteMany({ where: { productId: { in: productIds } } }),
    prisma.productOffer.deleteMany({ where: { OR: [{ companyId: { in: companyIds } }, { productId: { in: productIds } }] } }),
    prisma.productEdit.deleteMany({ where: { OR: [{ productId: { in: productIds } }, { companyId: { in: companyIds } }] } }),
    prisma.productRevision.deleteMany({ where: { productId: { in: productIds } } }),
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
  console.log("dk live data removed");
}

main().finally(() => prisma.$disconnect());
