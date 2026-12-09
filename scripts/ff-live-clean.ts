/**
 * Уборка живого прогона слайса FF. Снимает всё, что завёл `ff-live-seed.ts`: заметки,
 * задачи, участие, предложения, паспорта, предприятия и учётные записи с их сеансами.
 */
import { prisma } from "../src/lib/prisma";

const TAG = "fflive";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: `${TAG}_` } },
    select: { id: true, username: true },
  });
  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: `${TAG} ` } },
    select: { id: true },
  });
  const products = await prisma.product.findMany({
    where: { slug: { startsWith: `${TAG}-` } },
    select: { id: true },
  });
  const productIds = products.map((p) => p.id);
  const companyIds = companies.map((c) => c.id);

  const notes = await prisma.productNote.deleteMany({ where: { productId: { in: productIds } } });
  const tasks = await prisma.companyTask.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.productMember.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.productMemberInvite.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.productOffer.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.productEdit.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  await prisma.companyActionLog.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.companyTeamRole.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
  await prisma.session.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
  await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });

  console.log(
    JSON.stringify({
      users: users.length,
      companies: companyIds.length,
      products: productIds.length,
      notes: notes.count,
      tasks: tasks.count,
    }),
  );
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
