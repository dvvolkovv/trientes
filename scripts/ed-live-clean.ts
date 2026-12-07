/**
 * Уборка живого прогона слайса ED. Снимает только своё: записи, предприятия и паспорта с
 * приставкой `edlive`, вместе с участием, приглашениями, журналом и уведомлениями.
 */
import { prisma } from "../src/lib/prisma";

const TAG = "edlive";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: `${TAG}_` } },
    select: { id: true, username: true },
  });
  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: TAG } },
    select: { id: true },
  });
  const products = await prisma.product.findMany({
    where: { slug: { startsWith: TAG } },
    select: { id: true },
  });
  const userIds = users.map((u) => u.id);
  const companyIds = companies.map((c) => c.id);
  const productIds = products.map((p) => p.id);

  await prisma.productMemberInvite.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.productMember.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.productEdit.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.productRevision.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  await prisma.companyActionLog.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.companyMember.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
  await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });

  console.log(
    JSON.stringify({ users: users.length, companies: companyIds.length, products: productIds.length }, null, 2),
  );
}

main().finally(() => prisma.$disconnect());
