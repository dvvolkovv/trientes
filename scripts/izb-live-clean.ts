/** Уборка живого прогона экрана занятия (вариант B). */
import "dotenv/config";
import { prisma } from "@/lib/prisma";

async function main() {
  const cos = await prisma.company.findMany({ where: { legalName: "IZB studio GmbH" }, select: { id: true } });
  const ids = cos.map((c) => c.id);
  await prisma.classSlot.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.productOffer.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.product.deleteMany({ where: { createdByCompanyId: { in: ids } } });
  await prisma.company.deleteMany({ where: { id: { in: ids } } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "izblive_" } } });
  console.log("убрано предприятий", ids.length);
}
main().finally(() => prisma.$disconnect());
