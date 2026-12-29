import { prisma } from "../src/lib/prisma";
async function main() {
  const cs = await prisma.company.findMany({ where: { displayName: "jqlive лавка" }, select: { id: true } });
  for (const c of cs) {
    await prisma.stockMovement.deleteMany({ where: { companyId: c.id } });
    await prisma.stockWriteOff.deleteMany({ where: { companyId: c.id } });
    await prisma.product.deleteMany({ where: { createdByCompanyId: c.id } });
    await prisma.userNotification.deleteMany({ where: { companyId: c.id } });
    await prisma.company.delete({ where: { id: c.id } });
  }
  await prisma.user.deleteMany({ where: { username: { in: ["jqlive_owner", "jqlive_keeper"] } } });
  console.log("clean", cs.length);
}
main().finally(() => prisma.$disconnect());
