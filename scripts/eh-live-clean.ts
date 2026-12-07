/** Уборка живого прогона EH: всё, что завёл `eh-live-seed.ts`. */
import { prisma } from "../src/lib/prisma";

const TAG = "ehlive";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: `${TAG}_` } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: `${TAG} ` } },
    select: { id: true },
  });
  const companyIds = companies.map((c) => c.id);

  await prisma.productOffer.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.product.deleteMany({ where: { slug: { startsWith: `${TAG}-` } } });
  await prisma.staffMfa.deleteMany({ where: { userId: { in: ids } } });
  await prisma.staffGrant.deleteMany({ where: { userId: { in: ids } } });
  await prisma.staffMember.deleteMany({ where: { userId: { in: ids } } });
  await prisma.companyDocument.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.complianceCase.deleteMany({ where: { title: { contains: TAG } } });
  // Аудит ссылается на автора с `RESTRICT` (урок AU): чистим до людей.
  await prisma.adminAuditLog.deleteMany({ where: { actorId: { in: ids } } });
  await prisma.adminNotification.deleteMany({ where: { title: { contains: TAG } } });
  await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log(JSON.stringify({ users: ids.length, companies: companyIds.length }));
}

main().finally(() => prisma.$disconnect());
