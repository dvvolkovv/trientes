/** Уборка живого прогона GI. Паспорт переживает предприятие (правило BB) — руками. */
import { prisma } from "../src/lib/prisma";

const TAG = "gilive";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: `${TAG}_` } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  const links = await prisma.referralLink.deleteMany({
    where: { OR: [{ recommenderUserId: { in: ids } }, { claimedByUserId: { in: ids } }] },
  });
  const products = await prisma.product.deleteMany({ where: { slug: { startsWith: `${TAG}-` } } });
  const companies = await prisma.company.deleteMany({ where: { displayName: { startsWith: `${TAG} ` } } });
  const notes = await prisma.userNotification.deleteMany({ where: { userId: { in: ids } } });
  const gone = await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log(
    JSON.stringify(
      { links: links.count, products: products.count, companies: companies.count, notifications: notes.count, users: gone.count },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
