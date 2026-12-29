/** Уборка живого прогона слайса JR. */
import { prisma } from "../src/lib/prisma";

async function main() {
  const shop = await prisma.company.findFirst({ where: { displayName: "jrlive лавка" } });
  if (shop) {
    await prisma.productEdit.deleteMany({ where: { product: { createdByCompanyId: shop.id } } });
    await prisma.companyActionLog.deleteMany({ where: { companyId: shop.id } });
    await prisma.product.deleteMany({ where: { createdByCompanyId: shop.id } });
    await prisma.companyMember.deleteMany({ where: { companyId: shop.id } });
    await prisma.company.delete({ where: { id: shop.id } });
  }
  await prisma.user.deleteMany({ where: { username: "jrlive_owner" } });
  console.log("clean");
}

main().finally(() => prisma.$disconnect());
