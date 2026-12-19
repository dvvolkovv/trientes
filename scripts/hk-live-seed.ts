/**
 * Посев живого прогона слайса HK (трудовой договор и увольнение). Убирается
 * `scripts/hk-live-clean.ts`.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

async function user(username: string, locale: string, first: string, last: string) {
  const u = await prisma.user.create({
    data: {
      username,
      email: `${username}@example.test`,
      name: `${first} ${last}`,
      firstName: first,
      lastName: last,
      preferredLocale: locale,
      role: "USER",
    },
    select: { id: true, username: true },
  });
  const token = randomBytes(24).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId: u.id, expires: new Date(Date.now() + 7 * 86400_000), createdAt: new Date() },
  });
  return { ...u, token };
}

async function main() {
  const owner = await user("hklive_owner", "ru", "Олег", "Владелец");
  const hr = await user("hklive_hr", "ru", "Карина", "Кадрова");
  const person = await user("hklive_person", "ru", "Анна", "Петрова");

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: "HK live GmbH",
      displayName: "HK live лавка",
      status: "APPROVED",
      country: "Austria",
      countryCode: "AT",
      city: "Wien",
      activities: ["goods"],
      members: {
        create: [
          { userId: owner.id, role: "OWNER" },
          { userId: hr.id, role: "VIEWER" },
        ],
      },
    },
    select: { id: true },
  });

  // Кадровику — роль с правом `hiring: EDIT` и ничем больше: договор готовит он,
  // подписывает от имени предприятия владелец.
  const role = await prisma.companyTeamRole.create({
    data: { companyId: company.id, name: "Кадровик", permissions: { hiring: "EDIT" } },
    select: { id: true },
  });
  await prisma.companyMember.update({
    where: { companyId_userId: { companyId: company.id, userId: hr.id } },
    data: { roleId: role.id, role: "VIEWER" },
  });

  // Профиль страны: законный минимум срока предупреждения.
  await prisma.countryProfile.upsert({
    where: { country: "AT" },
    create: { country: "AT", active: true, noticeDays: 14, employmentNote: "Сроки часто задаёт коллективный договор." },
    update: { noticeDays: 14, employmentNote: "Сроки часто задаёт коллективный договор." },
  });

  console.log(
    JSON.stringify(
      {
        companyId: company.id,
        owner: { id: owner.id, token: owner.token },
        hr: { id: hr.id, token: hr.token },
        person: { id: person.id, token: person.token },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
