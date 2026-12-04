/**
 * Уборка за живым прогоном слайса DJ: всё, что завёл `dj-live-seed.ts`.
 *
 *   npx tsx scripts/dj-live-clean.ts
 */
import { prisma } from "../src/lib/prisma";

const TAG = "djlive";

async function main() {
  const users = await prisma.user.findMany({ where: { username: { startsWith: TAG } }, select: { id: true } });
  const companies = await prisma.company.findMany({ where: { legalName: { startsWith: TAG } }, select: { id: true } });
  const products = await prisma.product.findMany({ where: { slug: { startsWith: TAG } }, select: { id: true } });
  const companyIds = companies.map((c) => c.id);
  const userIds = users.map((u) => u.id);
  const productIds = products.map((p) => p.id);

  await prisma.$transaction([
    // Посещения и абонементы — явными строками: уборка должна читаться, а не надеяться
    // на каскад (правило уборки DI).
    prisma.passVisit.deleteMany({ where: { pass: { companyId: { in: companyIds } } } }),
    prisma.pass.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.classBooking.deleteMany({ where: { slot: { companyId: { in: companyIds } } } }),
    prisma.classSlot.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.stockMovement.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.saleLine.deleteMany({ where: { sale: { companyId: { in: companyIds } } } }),
    prisma.sale.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.stockBalance.deleteMany({ where: { warehouse: { companyId: { in: companyIds } } } }),
    prisma.warehouse.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.productOffer.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.productEdit.deleteMany({ where: { productId: { in: productIds } } }),
    prisma.product.deleteMany({ where: { id: { in: productIds } } }),
    prisma.companyActionLog.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.companyMemberPoint.deleteMany({ where: { member: { companyId: { in: companyIds } } } }),
    prisma.companyPoint.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.companyMember.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.companyTeamRole.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.complianceCase.deleteMany({ where: { subjectId: { in: [...companyIds, ...productIds] } } }),
    prisma.company.deleteMany({ where: { id: { in: companyIds } } }),
    prisma.session.deleteMany({ where: { userId: { in: userIds } } }),
    prisma.account.deleteMany({ where: { userId: { in: userIds } } }),
    prisma.user.deleteMany({ where: { id: { in: userIds } } }),
  ]);

  console.log(`убрано: предприятий ${companies.length}, паспортов ${products.length}, записей ${users.length}`);
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
