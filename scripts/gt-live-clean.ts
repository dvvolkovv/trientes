/** Уборка живого прогона слайса GT. */
import { prisma } from "../src/lib/prisma";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { in: ["gtlive_owner", "gtlive_worker"] } },
    select: { id: true },
  });
  const companies = await prisma.company.findMany({
    where: { displayName: { startsWith: "gtlive" } },
    select: { id: true },
  });
  const ids = companies.map((c) => c.id);
  await prisma.product.deleteMany({ where: { createdByCompanyId: { in: ids } } });
  await prisma.company.deleteMany({ where: { id: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
  console.log(JSON.stringify({ companies: ids.length, users: users.length }));
  await prisma.$disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });
