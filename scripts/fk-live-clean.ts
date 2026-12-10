/**
 * Уборка за живым прогоном слайса FK: всё, что завёл `fk-live-seed.ts`.
 *
 *   npx tsx scripts/fk-live-clean.ts
 */
import { prisma } from "../src/lib/prisma";

const TAG = "fklive";

async function main() {
  const users = await prisma.user.findMany({ where: { username: { startsWith: TAG } }, select: { id: true } });
  const companies = await prisma.company.findMany({ where: { legalName: { startsWith: TAG } }, select: { id: true } });
  const products = await prisma.product.findMany({ where: { slug: { startsWith: TAG } }, select: { id: true } });
  const companyIds = companies.map((c) => c.id);
  const userIds = users.map((u) => u.id);
  const productIds = products.map((p) => p.id);

  await prisma.$transaction([
    // Записи уходят каскадом за слотом, но снимаем явно: уборка должна читаться по
    // строкам, а не надеяться на каскад.
    prisma.customerMessage.deleteMany({ where: { thread: { companyId: { in: companyIds } } } }),
    prisma.customerThread.deleteMany({ where: { companyId: { in: companyIds } } }),
    // Отзывы — до записей: у отзыва ссылка на запись рвётся, но строка остаётся, а
    // прогон должен убрать за собой всё.
    prisma.productReview.deleteMany({ where: { OR: [{ productId: { in: productIds } }, { userId: { in: userIds } }] } }),
    // Личные нитки с преподавателем (слайс FK): сообщения, потом сами нитки.
    prisma.specialistMessage.deleteMany({
      where: { thread: { OR: [{ specialistUserId: { in: userIds } }, { customerUserId: { in: userIds } }] } },
    }),
    prisma.specialistThread.deleteMany({
      where: { OR: [{ specialistUserId: { in: userIds } }, { customerUserId: { in: userIds } }] },
    }),
    prisma.classBooking.deleteMany({ where: { slot: { companyId: { in: companyIds } } } }),
    prisma.classWaitlist.deleteMany({ where: { slot: { companyId: { in: companyIds } } } }),
    prisma.classSlot.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.productOffer.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.productEdit.deleteMany({ where: { productId: { in: productIds } } }),
    prisma.product.deleteMany({ where: { id: { in: productIds } } }),
    prisma.companyActionLog.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.companyMemberPoint.deleteMany({ where: { member: { companyId: { in: companyIds } } } }),
    prisma.companyPoint.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.companyMember.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.companyTeamRole.deleteMany({ where: { companyId: { in: companyIds } } }),
    prisma.complianceCase.deleteMany({ where: { subjectId: { in: [...companyIds, ...productIds] } } }),
    prisma.company.deleteMany({ where: { id: { in: companyIds } } }),
    prisma.specialistProfile.deleteMany({ where: { userId: { in: userIds } } }),
    prisma.session.deleteMany({ where: { userId: { in: userIds } } }),
    prisma.account.deleteMany({ where: { userId: { in: userIds } } }),
    prisma.user.deleteMany({ where: { id: { in: userIds } } }),
  ]);

  console.log(`убрано: предприятий ${companies.length}, паспортов ${products.length}, записей ${users.length}`);
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
