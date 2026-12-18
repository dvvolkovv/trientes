/** Уборка посева слайса GW. */
import "dotenv/config";
import { prisma } from "@/lib/prisma";

const TAG = "gwlive";

async function main() {
  const owner = await prisma.user.findUnique({ where: { username: `${TAG}_owner` } });
  if (!owner) {
    console.log("nothing to clean");
    return;
  }
  const companies = await prisma.company.findMany({
    where: { ownerUserId: owner.id },
    select: { id: true },
  });
  for (const co of companies) {
    await prisma.stockBalance.deleteMany({ where: { warehouse: { companyId: co.id } } });
    await prisma.warehouse.deleteMany({ where: { companyId: co.id } });
    await prisma.productOffer.deleteMany({ where: { companyId: co.id } });
    await prisma.product.deleteMany({ where: { createdByCompanyId: co.id } });
    await prisma.companyPoint.deleteMany({ where: { companyId: co.id } });
    await prisma.companyMember.deleteMany({ where: { companyId: co.id } });
    await prisma.company.delete({ where: { id: co.id } });
  }
  await prisma.user.delete({ where: { id: owner.id } });
  console.log("cleaned");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
