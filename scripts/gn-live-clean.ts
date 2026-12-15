/**
 * Уборка живого прогона GN. Снимает временные записи, их предприятие с точкой и
 * **звонки, которые прогон послал настоящим владельцам платформы**: аудитория
 * звонка — владельцы и сотрудники очереди, и прогон будит их по-настоящему
 * (прецедент: побочный след живого прогона DN).
 */
import { prisma } from "../src/lib/prisma";

const TAG = "gnlive";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: `${TAG}_` } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);

  const companies = await prisma.company.findMany({
    where: { ownerUserId: { in: ids } },
    select: { id: true, points: { select: { id: true } } },
  });
  const pointIds = companies.flatMap((c) => c.points.map((p) => p.id));

  const cases = await prisma.complianceCase.findMany({
    where: {
      OR: [
        { subjectType: "POINT", subjectId: { in: pointIds } },
        { subjectType: "COMPANY", subjectId: { in: companies.map((c) => c.id) } },
      ],
    },
    select: { id: true },
  });
  const caseIds = cases.map((c) => c.id);

  const bells = await prisma.adminNotification.deleteMany({ where: { caseId: { in: caseIds } } });
  await prisma.complianceCase.deleteMany({ where: { id: { in: caseIds } } });
  await prisma.company.deleteMany({ where: { id: { in: companies.map((c) => c.id) } } });
  const gone = await prisma.user.deleteMany({ where: { id: { in: ids } } });

  console.log(
    `убрано: записей ${gone.count}, предприятий ${companies.length}, дел ${caseIds.length}, звонков ${bells.count}`,
  );
}

main().finally(() => prisma.$disconnect());
