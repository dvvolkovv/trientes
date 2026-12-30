import { prisma } from "../src/lib/prisma";
async function main() {
  const users = await prisma.user.findMany({ where: { username: { startsWith: "jtlive_" } }, select: { id: true } });
  const companies = await prisma.company.findMany({ where: { displayName: { startsWith: "jtlive" } }, select: { id: true } });
  const cids = companies.map((c) => c.id);
  await prisma.companyActionLog.deleteMany({ where: { companyId: { in: cids } } });
  await prisma.productOffer.deleteMany({ where: { companyId: { in: cids } } });
  await prisma.product.deleteMany({ where: { slug: { startsWith: "jtlive-" } } });
  await prisma.company.deleteMany({ where: { id: { in: cids } } });
  await prisma.session.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
  await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
  console.log({ users: users.length, companies: cids.length });
}
main().finally(() => prisma.$disconnect());
