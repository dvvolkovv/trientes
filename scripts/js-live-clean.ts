/** Уборка живого прогона слайса JS. */
import { prisma } from "../src/lib/prisma";

async function main() {
  const shops = await prisma.company.findMany({ where: { displayName: { startsWith: "jslive лавка" } }, select: { id: true } });
  const ids = shops.map((s) => s.id);
  const props = await prisma.rubricProposal.findMany({
    where: { supports: { some: { companyId: { in: ids } } } },
    select: { id: true, createdRubricId: true },
  });
  await prisma.productEdit.deleteMany({ where: { product: { createdByCompanyId: { in: ids } } } });
  await prisma.product.deleteMany({ where: { createdByCompanyId: { in: ids } } });
  await prisma.rubricProposal.deleteMany({ where: { id: { in: props.map((p) => p.id) } } });
  const rubricIds = props.map((p) => p.createdRubricId).filter((x): x is string => Boolean(x));
  await prisma.rubric.deleteMany({ where: { id: { in: rubricIds } } });
  await prisma.adminAuditLog.deleteMany({ where: { targetType: "RubricProposal", targetId: { in: props.map((p) => p.id) } } });
  await prisma.userNotification.deleteMany({ where: { user: { username: { startsWith: "jslive_" } } } });
  await prisma.companyActionLog.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.companyMember.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.company.deleteMany({ where: { id: { in: ids } } });
  await prisma.adminAuditLog.deleteMany({ where: { actor: { username: { startsWith: "jslive_" } } } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "jslive_" } } });
  console.log("clean", { proposals: props.length, rubrics: rubricIds.length });
}

main().finally(() => prisma.$disconnect());
