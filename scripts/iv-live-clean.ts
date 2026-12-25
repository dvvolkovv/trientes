import { prisma } from "../src/lib/prisma";
async function main() {
  const companies = await prisma.company.findMany({ where: { displayName: { startsWith: "ivlive" } }, select: { id: true } });
  const sigs = await prisma.amlSignal.findMany({ where: { companyId: { in: companies.map((c) => c.id) } }, select: { id: true } });
  const cases = await prisma.complianceCase.findMany({ where: { subjectType: "AML_SIGNAL", subjectId: { in: sigs.map((s) => s.id) } }, select: { id: true } });
  await prisma.adminNotification.deleteMany({ where: { caseId: { in: cases.map((c) => c.id) } } });
  await prisma.complianceCase.deleteMany({ where: { id: { in: cases.map((c) => c.id) } } });
  await prisma.adminAuditLog.deleteMany({ where: { targetType: "AmlSignal", targetId: { in: sigs.map((s) => s.id) } } });
  for (const c of companies) {
    await prisma.sale.deleteMany({ where: { companyId: c.id } });
    await prisma.company.delete({ where: { id: c.id } });
  }
  const users = await prisma.user.deleteMany({ where: { username: { startsWith: "ivlive_" } } });
  console.log({ companies: companies.length, cases: cases.length, users: users.count });
}
main().finally(() => prisma.$disconnect());
