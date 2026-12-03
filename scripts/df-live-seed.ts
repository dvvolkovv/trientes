/**
 * Живой прогон слайса DF: закрытое досье и доступы к нему.
 *
 * Заводит специалиста с включённым профилем, предприятие с живым листингом и
 * трёх человек с разными правами: кадровика (`hiring: EDIT`), наблюдателя
 * (`hiring: VIEW`) и члена без права вовсе. Живых людей и живые предприятия
 * ради проверки не трогаем (правило BX и CS); убирает `scripts/df-live-clean.ts`.
 *
 *   npx tsx scripts/df-live-seed.ts
 */
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { DAY_KEYS } from "../src/lib/specialists/availability";

const prisma = new PrismaClient();

function alwaysOn() {
  const week: Record<string, boolean[]> = {};
  for (const d of DAY_KEYS) week[d] = [true, true, true];
  return week;
}

async function user(username: string, firstName: string, lastName: string) {
  const row = await prisma.user.create({
    data: { username, firstName, lastName, preferredLocale: "ru" },
  });
  const sessionToken = randomBytes(24).toString("hex");
  await prisma.session.create({
    data: { sessionToken, userId: row.id, expires: new Date(Date.now() + 8 * 3600_000) },
  });
  return { id: row.id, username, sessionToken };
}

async function main() {
  const pro = await user("dflive_pro", "Иржи", "Электрик");
  const owner = await user("dflive_owner", "Ольга", "Владелец");
  const hr = await user("dflive_hr", "Пётр", "Кадровик");
  const watcher = await user("dflive_watch", "Ева", "Наблюдатель");
  const stranger = await user("dflive_plain", "Карел", "Безправный");

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: "DF live s.r.o.",
      displayName: "DF live монтаж",
      country: "CZ",
      city: "Praha",
      status: "APPROVED",
      members: { create: [{ userId: owner.id, role: "OWNER" }] },
    },
    select: { id: true, displayName: true },
  });

  const hrRole = await prisma.companyTeamRole.create({
    data: { companyId: company.id, name: "Кадровик", permissions: { hiring: "EDIT" } },
  });
  const watchRole = await prisma.companyTeamRole.create({
    data: { companyId: company.id, name: "Смотрит досье", permissions: { hiring: "VIEW" } },
  });
  const plainRole = await prisma.companyTeamRole.create({
    data: { companyId: company.id, name: "Кладовщик", permissions: { warehouses: "EDIT" } },
  });

  await prisma.companyMember.createMany({
    data: [
      { companyId: company.id, userId: hr.id, role: "VIEWER", roleId: hrRole.id },
      { companyId: company.id, userId: watcher.id, role: "VIEWER", roleId: watchRole.id },
      { companyId: company.id, userId: stranger.id, role: "VIEWER", roleId: plainRole.id },
    ],
  });

  await prisma.specialistProfile.create({
    data: {
      userId: pro.id,
      enabled: true,
      skills: ["electrician"],
      headline: "Электрика в квартирах и офисах",
      priceText: "от 50 € · выезд 15 €",
      zoneLat: 50.0874654,
      zoneLon: 14.4212535,
      zoneLabel: "Староместская площадь",
      radiusKm: 8,
      timezone: "Europe/Prague",
      availability: alwaysOn(),
      availableNow: true,
    },
  });

  console.log(JSON.stringify({ pro, owner, hr, watcher, stranger, company }, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
