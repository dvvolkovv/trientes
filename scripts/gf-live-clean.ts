/** Уборка живого прогона слайса GF. Удаляет только свои временные записи. */
import "dotenv/config";
import { prisma } from "@/lib/prisma";

const TAG = "gflive";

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

  // Направления уходят каскадом за человеком, но считаем их вслух: прогон
  // заводит их руками, и число — проверка, что убрали ровно своё.
  const services = await prisma.specialistService.count({ where: { userId: { in: ids } } });

  for (const c of companies) {
    await prisma.companyActionLog.deleteMany({ where: { companyId: c.id } });
    await prisma.company.delete({ where: { id: c.id } }).catch(() => {});
  }
  for (const id of ids) await prisma.user.delete({ where: { id } }).catch(() => {});

  console.log(
    JSON.stringify({ users: ids.length, companies: companies.length, services }, null, 2),
  );
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
