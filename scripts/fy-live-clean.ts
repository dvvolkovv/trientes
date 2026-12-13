/** Уборка живого прогона FY. */
import "dotenv/config";
import { prisma } from "@/lib/prisma";

const TAG = "fylive";

async function main() {
  const owner = await prisma.user.findUnique({ where: { username: `${TAG}_owner` } });
  const companies = await prisma.company.findMany({ where: { displayName: { startsWith: "FY live" } }, select: { id: true } });
  for (const c of companies) {
    await prisma.classSlot.deleteMany({ where: { companyId: c.id } });
    await prisma.productOffer.deleteMany({ where: { companyId: c.id } });
    await prisma.stockBalance.deleteMany({ where: { warehouse: { companyId: c.id } } });
    await prisma.warehouse.deleteMany({ where: { companyId: c.id } });
    await prisma.companyPoint.deleteMany({ where: { companyId: c.id } });
  }
  await prisma.product.deleteMany({ where: { slug: { startsWith: `${TAG}-` } } });
  for (const c of companies) await prisma.company.delete({ where: { id: c.id } }).catch(() => {});
  if (owner) await prisma.user.delete({ where: { id: owner.id } }).catch(() => {});
  console.log("cleaned");
}

main().finally(() => prisma.$disconnect());
