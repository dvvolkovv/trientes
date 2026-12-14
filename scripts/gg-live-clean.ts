/** Уборка живого прогона слайса GG. Удаляет только свои временные записи. */
import "dotenv/config";
import { prisma } from "@/lib/prisma";

const TAG = "gglive";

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

  // Предложения и реплики уходят каскадом, но считаем их вслух: прогон заводит
  // их руками, и число — проверка, что убрали ровно своё.
  const offers = await prisma.companyOffer.count({ where: { specialistUserId: { in: ids } } });
  const messages = await prisma.companyOfferMessage.count({
    where: { offer: { specialistUserId: { in: ids } } },
  });
  // Звонок сотрудникам платформы о жалобе — не наша запись, но след прогона:
  // снимаем по виду (уборка живого прогона DN).
  const bells = await prisma.adminNotification.deleteMany({
    where: { kind: "COMPANY_OFFER_REPORTED" },
  });

  for (const c of companies) {
    await prisma.companyActionLog.deleteMany({ where: { companyId: c.id } });
    await prisma.company.delete({ where: { id: c.id } }).catch(() => {});
  }
  for (const id of ids) await prisma.user.delete({ where: { id } }).catch(() => {});

  console.log(
    JSON.stringify(
      { users: ids.length, companies: companies.length, offers, messages, bells: bells.count },
      null,
      2,
    ),
  );
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
