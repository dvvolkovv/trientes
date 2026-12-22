/** Посев живого прогона слайса IE (справка «ℹ Что это?»). Убирает scripts/ie-live-clean.ts. */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

async function session(userId: string) {
  const token = randomBytes(24).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 7 * 864e5) },
  });
  return token;
}

async function main() {
  const owner = await prisma.user.create({
    data: { username: "ielive_owner", name: "IE Владелец", preferredLocale: "ru" },
  });
  const worker = await prisma.user.create({
    data: { username: "ielive_worker", name: "IE Сотрудник", preferredLocale: "ru" },
  });

  // Предприятие с одобренным KYB: только у такого открывается приём платежей
  // (реестр модулей GS), и только на нём проверяется обязательный показ справки.
  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: "IE Help s.r.o.",
      displayName: "ielive лавка",
      status: "APPROVED",
      countryCode: "CZ",
      city: "Praha",
      activities: ["goods"],
      description: "Проверка справки",
      kybStatus: "APPROVED",
      members: {
        create: [
          { userId: owner.id, role: "OWNER" },
          { userId: worker.id, role: "EDITOR" },
        ],
      },
    },
  });

  console.log(JSON.stringify({
    ownerSession: await session(owner.id),
    workerSession: await session(worker.id),
    companyId: company.id,
  }, null, 2));
}

main().finally(() => prisma.$disconnect());
