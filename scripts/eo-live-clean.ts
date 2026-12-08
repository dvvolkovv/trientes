/** Уборка живого прогона EO: своё — под корень, живое прода не трогаем. */
import { prisma } from "../src/lib/prisma";

const TAG = "eolive";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: `${TAG}_` } },
    select: { id: true },
  });
  const userIds = users.map((u) => u.id);
  const companies = await prisma.company.findMany({
    where: { displayName: { startsWith: "EO live" } },
    select: { id: true },
  });
  const companyIds = companies.map((c) => c.id);

  await prisma.productOffer.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.product.deleteMany({ where: { slug: { startsWith: `${TAG}-` } } });
  await prisma.webhookDelivery.deleteMany({ where: { webhook: { companyId: { in: companyIds } } } });
  await prisma.companyEvent.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
  await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });

  console.log(JSON.stringify({ users: userIds.length, companies: companyIds.length }));
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
