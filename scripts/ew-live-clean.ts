/** Уборка живого прогона EW: всё, что завёл `ew-live-seed.ts`. */
import { prisma } from "../src/lib/prisma";

const TAG = "ewlive";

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
  const companyIds = companies.map((c) => c.id);
  const productIds = (
    await prisma.product.findMany({ where: { slug: { startsWith: `${TAG}-` } }, select: { id: true } })
  ).map((p) => p.id);

  await prisma.supplyOrderMessage.deleteMany({ where: { order: { companyId: { in: companyIds } } } });
  await prisma.supplyOrderLine.deleteMany({ where: { order: { companyId: { in: companyIds } } } });
  await prisma.supplyOrder.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.reorderRule.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.supplyResponsible.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.supplier.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.wholesalePrice.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.saleLine.deleteMany({ where: { sale: { companyId: { in: companyIds } } } });
  await prisma.sale.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.stockMovement.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.stockBalance.deleteMany({ where: { warehouse: { companyId: { in: companyIds } } } });
  await prisma.warehouse.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.companyPoint.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.productOffer.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.productEdit.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  await prisma.companyEvent.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.companyActionLog.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.companyMember.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.companyTeamRole.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.session.deleteMany({ where: { userId: { in: ids } } });
  await prisma.adminAuditLog.deleteMany({ where: { actorId: { in: ids } } });
  await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log(JSON.stringify({ users: ids.length, companies: companyIds.length, products: productIds.length }));
}

main().finally(() => prisma.$disconnect());
