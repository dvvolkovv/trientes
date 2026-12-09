/**
 * Уборка живого прогона слайса FD. Снимает всё, что завёл `fd-live-seed.ts`, вместе с
 * подтверждениями, журналом и строками аудита: прогон не должен оставлять следов в
 * живых числах (правило всех прежних прогонов).
 */
import { prisma } from "../src/lib/prisma";

const TAG = "fdlive";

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

  const attestations = await prisma.productAttestation.count({
    where: { OR: [{ productId: { in: productIds } }, { expertCompanyId: { in: companyIds } }] },
  });

  await prisma.productAttestation.deleteMany({
    where: { OR: [{ productId: { in: productIds } }, { expertCompanyId: { in: companyIds } }] },
  });
  await prisma.productOffer.deleteMany({ where: { OR: [{ productId: { in: productIds } }, { companyId: { in: companyIds } }] } });
  await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  await prisma.companyActionLog.deleteMany({ where: { companyId: { in: companyIds } } });
  // Строки аудита снимаются **до** записей людей: у `actorId` стоит `ON DELETE RESTRICT`
  // (уборка AU уже упиралась в это).
  const audit = await prisma.adminAuditLog.deleteMany({
    where: { OR: [{ actorId: { in: userIds } }, { targetId: { in: companyIds } }] },
  });
  await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
  await prisma.staffMfa.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.staffMember.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.staffGrant.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.adminNotification.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });

  console.log(
    JSON.stringify(
      { users: userIds.length, companies: companyIds.length, products: productIds.length, attestations, audit: audit.count },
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
