import { prisma } from "../src/lib/prisma";
async function main() {
  const cs = await prisma.company.findMany({ where: { displayName: "iplive лавка" }, select: { id: true } });
  for (const c of cs) {
    await prisma.stockMovement.deleteMany({ where: { companyId: c.id } });
    await prisma.product.deleteMany({ where: { createdByCompanyId: c.id } });
    await prisma.company.delete({ where: { id: c.id } });
  }
  await prisma.user.deleteMany({ where: { username: "iplive_owner" } });
  console.log("clean", cs.length);
}
main().finally(() => prisma.$disconnect());
