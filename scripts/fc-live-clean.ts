/**
 * Уборка живого прогона слайса FC. Снимается всё, что завёл посев, и всё, что
 * прогон завёл сам: заявки производителя, заявка «письмо с домена» с письмами,
 * целями и приглашениями, дела комплайнса, звонки сотрудникам (по виду, а не по
 * автору — след прогона DN), строки журналов предприятий.
 */
import { prisma } from "../src/lib/prisma";

const TAG = "fclive";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: `${TAG}_` } },
    select: { id: true },
  });
  const userIds = users.map((u) => u.id);
  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: `${TAG} ` } },
    select: { id: true },
  });
  const companyIds = companies.map((c) => c.id);
  const products = await prisma.product.findMany({
    where: { slug: { startsWith: `${TAG}-` } },
    select: { id: true },
  });
  const productIds = products.map((p) => p.id);

  // Заявки «письмо с домена» прогона: те, что несут наши цели.
  const claims = await prisma.domainClaim.findMany({
    where: { targets: { some: { subjectId: { in: productIds } } } },
    select: { id: true },
  });
  const claimIds = claims.map((c) => c.id);

  const productClaims = await prisma.productClaim.findMany({
    where: { productId: { in: productIds } },
    select: { id: true },
  });

  const caseSubjects = [
    ...claimIds.map((id) => ({ subjectType: "DOMAIN_CLAIM" as const, subjectId: id })),
    ...productClaims.map((c) => ({ subjectType: "PRODUCT_CLAIM" as const, subjectId: c.id })),
  ];

  for (const s of caseSubjects) {
    const row = await prisma.complianceCase.findUnique({
      where: { subjectType_subjectId: { subjectType: s.subjectType, subjectId: s.subjectId } },
      select: { id: true },
    });
    if (row === null) continue;
    await prisma.caseEvent.deleteMany({ where: { caseId: row.id } });
    await prisma.caseMessage.deleteMany({ where: { caseId: row.id } });
    await prisma.caseCheck.deleteMany({ where: { caseId: row.id } });
    await prisma.caseDocument.deleteMany({ where: { caseId: row.id } });
    await prisma.caseTimeEntry.deleteMany({ where: { caseId: row.id } });
    await prisma.adminNotification.deleteMany({ where: { caseId: row.id } });
    await prisma.complianceCase.delete({ where: { id: row.id } });
  }

  await prisma.domainClaim.deleteMany({ where: { id: { in: claimIds } } });
  await prisma.productClaim.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.productEdit.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.product.deleteMany({ where: { id: { in: productIds } } });

  await prisma.companyActionLog.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.adminAuditLog.deleteMany({ where: { actorId: { in: userIds } } });
  await prisma.staffGrant.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.staffMember.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });

  console.log(
    JSON.stringify(
      {
        users: userIds.length,
        companies: companyIds.length,
        products: productIds.length,
        domainClaims: claimIds.length,
        productClaims: productClaims.length,
      },
      null,
      2,
    ),
  );
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
