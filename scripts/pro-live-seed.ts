/**
 * Живой прогон слайса DB: временные специалист и заказчик со своими сеансами.
 *
 * Живых людей ради проверки не трогаем (правило прогонов BX и CS): всё, что
 * заводит скрипт, убирает `scripts/pro-live-clean.ts` каскадом.
 *
 *   npx tsx scripts/pro-live-seed.ts
 */
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { defaultAvailability, DAY_KEYS } from "../src/lib/specialists/availability";

const prisma = new PrismaClient();

/** Весь день все части суток: прогон не должен зависеть от часа, в который идёт. */
function alwaysOn() {
  const week = defaultAvailability();
  for (const day of DAY_KEYS) week[day] = [true, true, true];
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
  const pro = await user("dblive_pro", "Марек", "Новак");
  const cust = await user("dblive_cust", "Ольга", "Сергеева");

  await prisma.specialistProfile.create({
    data: {
      userId: pro.id,
      enabled: true,
      skills: ["plumber", "handyman"],
      headline: "Сантехника и мелкий ремонт, приезжаю в тот же день",
      about:
        "Беру заказы по квартирам: смесители, стояки, сборка мебели.\nПриезжаю со своим инструментом.",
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

  console.log(JSON.stringify({ pro, cust }, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
