/**
 * Живой прогон слайса GC: группы разделов кабинета и переключатель контекста.
 *
 * Три временные записи на три состояния: обычный человек (контекста нет вовсе),
 * специалист (контекст есть), член двух предприятий (кнопки компаний в полосе).
 * Живых людей ради проверки не трогаем (правило BX и CS); убирает
 * `scripts/gc-live-clean.ts`.
 *
 *   npx tsx scripts/gc-live-seed.ts
 */
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { defaultAvailability } from "../src/lib/specialists/availability";

const prisma = new PrismaClient();

async function user(username: string, firstName: string) {
  const row = await prisma.user.create({
    data: { username, firstName, lastName: "Пробный", preferredLocale: "ru" },
  });
  const sessionToken = randomBytes(24).toString("hex");
  await prisma.session.create({
    data: { sessionToken, userId: row.id, expires: new Date(Date.now() + 6 * 3600_000) },
  });
  return { id: row.id, username, sessionToken };
}

async function main() {
  const plain = await user("gclive_plain", "Пётр");
  const pro = await user("gclive_pro", "Дмитрий");

  await prisma.specialistProfile.create({
    data: {
      userId: pro.id,
      enabled: true,
      skills: ["electrician", "tutor"],
      headline: "Электрик и репетитор",
      priceText: "от 45 € · выезд 15 €",
      zoneLat: 50.0875,
      zoneLon: 14.4213,
      zoneLabel: "Прага, Жижков",
      radiusKm: 5,
      timezone: "Europe/Prague",
      availability: defaultAvailability() as never,
      availableNow: true,
    },
  });

  // Два предприятия: кнопки компаний в полосе контекста должны показать оба.
  const companies: string[] = [];
  for (const name of ["GC живой магазин", "GC живая студия"]) {
    const co = await prisma.company.create({
      data: {
        ownerUserId: pro.id,
        legalName: `${name} s.r.o.`,
        displayName: name,
        country: "Czechia",
        countryCode: "CZ",
        city: "Praha",
        status: "APPROVED",
        email: "gc@example.org",
      },
    });
    await prisma.companyMember.create({
      data: { companyId: co.id, userId: pro.id, role: "OWNER" },
    });
    companies.push(co.id);
  }

  console.log(JSON.stringify({ plain, pro, companies }, null, 2));
}

main().finally(() => prisma.$disconnect());
