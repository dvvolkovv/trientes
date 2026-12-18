/** Уборка посева живого прогона слайса GX. */
import { prisma } from "../src/lib/prisma";

const TAG = "gxlive";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: `${TAG}_` } },
    select: { id: true, username: true },
  });
  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: TAG } },
    select: { id: true },
  });
  const companyIds = companies.map((c) => c.id);
  const points = await prisma.companyPoint.findMany({
    where: { companyId: { in: companyIds } },
    select: { id: true },
  });
  const subjectIds = [...companyIds, ...points.map((p) => p.id)];

  const cases = await prisma.complianceCase.deleteMany({
    where: { OR: [{ subjectId: { in: subjectIds } }, { title: { startsWith: TAG } }] },
  });
  const pointRows = await prisma.companyPoint.deleteMany({ where: { companyId: { in: companyIds } } });
  const companyRows = await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
  // Строки журнала аудита держат автора (RESTRICT) — чистим до людей (уборка AU).
  const audit = await prisma.adminAuditLog.deleteMany({
    where: { actorId: { in: users.map((u) => u.id) } },
  });
  const userRows = await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });

  console.log(
    JSON.stringify(
      {
        cases: cases.count,
        points: pointRows.count,
        companies: companyRows.count,
        audit: audit.count,
        users: userRows.count,
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
