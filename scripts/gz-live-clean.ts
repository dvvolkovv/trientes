/** Уборка живого прогона слайса GZ. Удаляет только свои временные записи. */
import { prisma } from "../src/lib/prisma";

const TAG = "gzlive";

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

  for (const c of companies) {
    await prisma.classStudentNote.deleteMany({ where: { companyId: c.id } });
    await prisma.studentContactShare.deleteMany({ where: { companyId: c.id } });
    await prisma.companyActionLog.deleteMany({ where: { companyId: c.id } });
    await prisma.product.deleteMany({ where: { createdByCompanyId: c.id } });
    await prisma.company.delete({ where: { id: c.id } });
  }
  if (ids.length) {
    await prisma.specialistMessage.deleteMany({
      where: { thread: { OR: [{ specialistUserId: { in: ids } }, { customerUserId: { in: ids } }] } },
    });
    await prisma.specialistThread.deleteMany({
      where: { OR: [{ specialistUserId: { in: ids } }, { customerUserId: { in: ids } }] },
    });
    await prisma.userNotification.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }
  const left = await prisma.product.count({ where: { slug: { startsWith: `${TAG}-` } } });
  if (left) await prisma.product.deleteMany({ where: { slug: { startsWith: `${TAG}-` } } });
  console.log(JSON.stringify({ users: ids.length, companies: companies.length, strayProducts: left }));
}

main().finally(() => prisma.$disconnect());
