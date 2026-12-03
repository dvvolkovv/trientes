/**
 * Живой прогон слайса DE: цикл заказа услуги без денег.
 *
 * Заводит специалиста с включённым профилем (Прага, круглосуточный график),
 * заказчика и предприятие с отметкой «может принимать заказы от имени компании»
 * — чтобы проверить снимок получателя при подтверждении выезда. Живых людей и
 * живые предприятия ради проверки не трогаем (правило BX и CS); убирает
 * `scripts/de-live-clean.ts`.
 *
 *   npx tsx scripts/de-live-seed.ts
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
  const pro = await user("delive_pro", "Марек", "Новак");
  const customer = await user("delive_cust", "Анна", "Заказчик");
  const owner = await user("delive_owner", "Ольга", "Владелец");

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: "DE live s.r.o.",
      displayName: "DE live мастерская",
      country: "CZ",
      city: "Praha",
      status: "APPROVED",
      members: {
        create: [
          { userId: owner.id, role: "OWNER" },
          { userId: pro.id, role: "EDITOR", canActForCompany: true },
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

  console.log(JSON.stringify({ pro, customer, owner, company }, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
