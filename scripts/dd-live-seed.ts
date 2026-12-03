/**
 * Живой прогон слайса DD: привязка специалиста к предприятию.
 *
 * Заводит владельца с предприятием, специалиста с включённым профилем и
 * человека без профиля (ему переключатель «от имени компании» давать нечего).
 * Живых людей и живые предприятия ради проверки не трогаем (правило BX и CS);
 * убирает `scripts/dd-live-clean.ts`.
 *
 *   npx tsx scripts/dd-live-seed.ts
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
    data: { sessionToken, userId: row.id, expires: new Date(Date.now() + 6 * 3600_000) },
  });
  return { id: row.id, username, sessionToken };
}

async function main() {
  const owner = await user("ddlive_owner", "Ольга", "Владелец");
  const pro = await user("ddlive_pro", "Марек", "Новак");
  const plain = await user("ddlive_plain", "Томаш", "Безпрофиля");

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: "DD live s.r.o.",
      displayName: "DD live студия",
      country: "CZ",
      city: "Praha",
      status: "APPROVED",
      members: {
        create: [
          { userId: owner.id, role: "OWNER" },
          { userId: plain.id, role: "EDITOR" },
        ],
      },
    },
    select: { id: true, displayName: true },
  });

  await prisma.specialistProfile.create({
    data: {
      userId: pro.id,
      enabled: true,
      skills: ["plumber", "handyman"],
      headline: "Сантехника и мелкий ремонт",
      priceText: "от 45 € · выезд 15 €",
      zoneLat: 50.0874654,
      zoneLon: 14.4212535,
      zoneLabel: "Староместская площадь",
      radiusKm: 6,
      timezone: "Europe/Prague",
      availability: alwaysOn(),
      availableNow: true,
    },
  });

  console.log(JSON.stringify({ owner, pro, plain, company }, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
