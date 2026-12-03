/**
 * Живой прогон слайса DC: каталог специалистов.
 *
 * Четыре временных профиля на три состояния (свободен, занят, вне графика) плюс
 * выключенный — он в каталоге появиться не должен. Живых людей ради проверки не
 * трогаем (правило прогонов BX и CS); убирает `scripts/dc-live-clean.ts`.
 *
 *   npx tsx scripts/dc-live-seed.ts
 */
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { defaultAvailability, DAY_KEYS } from "../src/lib/specialists/availability";

const prisma = new PrismaClient();

function alwaysOn() {
  const week = defaultAvailability();
  for (const day of DAY_KEYS) week[day] = [true, true, true];
  return week;
}

/**
 * График ровно на один день недели — не сегодняшний: состояние «вне графика».
 * Начинаем с пустой недели, а не с умолчания: умолчание само включает будни
 * днём и вечером, и профиль оказался бы свободен (поймано живым прогоном).
 */
function otherDayOnly(now = new Date()) {
  const week = {} as ReturnType<typeof defaultAvailability>;
  for (const day of DAY_KEYS) week[day] = [false, false, false];
  // `DAY_KEYS` начинается с понедельника, `getUTCDay` — с воскресенья.
  const todayIdx = (now.getUTCDay() + 6) % 7;
  week[DAY_KEYS[(todayIdx + 2) % 7]!] = [true, true, true];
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
  const free = await user("dclive_free", "Марек", "Новак");
  const busy = await user("dclive_busy", "Иван", "Дворжак");
  const off = await user("dclive_off", "Петра", "Светла");
  const hidden = await user("dclive_off2", "Томаш", "Черный");
  const cust = await user("dclive_cust", "Ольга", "Сергеева");

  const zone = { zoneLat: 50.0874654, zoneLon: 14.4212535, zoneLabel: "Староместская площадь", radiusKm: 6 };

  await prisma.specialistProfile.create({
    data: {
      userId: free.id,
      enabled: true,
      skills: ["plumber", "handyman"],
      headline: "Сантехника и мелкий ремонт, приезжаю в тот же день",
      priceText: "от 45 € · выезд 15 €",
      ...zone,
      timezone: "Europe/Prague",
      availability: alwaysOn(),
      availableNow: true,
    },
  });
  await prisma.specialistProfile.create({
    data: {
      userId: busy.id,
      enabled: true,
      skills: ["electrician"],
      headline: "Электрика в квартирах и офисах",
      ...zone,
      zoneLabel: "Жижков",
      timezone: "Europe/Prague",
      availability: alwaysOn(),
      availableNow: false,
    },
  });
  await prisma.specialistProfile.create({
    data: {
      userId: off.id,
      enabled: true,
      skills: ["tutor", "it"],
      headline: "Занятия и настройка техники",
      ...zone,
      zoneLabel: "Винограды",
      timezone: "Europe/Prague",
      availability: otherDayOnly(),
      availableNow: true,
    },
  });
  // Выключенный профиль: в каталоге его быть не должно вовсе.
  await prisma.specialistProfile.create({
    data: {
      userId: hidden.id,
      enabled: false,
      skills: ["plumber"],
      headline: "Выключенный профиль",
      ...zone,
      timezone: "Europe/Prague",
      availability: alwaysOn(),
      availableNow: true,
    },
  });

  console.log(JSON.stringify({ free, busy, off, hidden, cust }, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
