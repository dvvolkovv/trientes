/**
 * Посев живого прогона слайса FL (рабочий лист преподавателя, решение B2).
 * Снимает `fl-live-clean.ts`.
 *
 *   npx tsx scripts/fl-live-seed.ts
 *
 * Своё предприятие: живую Sangita прогон только читает. Две ученицы — **с именем** в
 * профиле и **без имени** (у второй переключателя согласия быть не должно); у первой два
 * посещённых занятия, чтобы проверить счёт «посещено занятий».
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";
import { generateTicketToken, hashTicketToken } from "../src/lib/classes/ticket";

const TAG = "fllive";
const PASSWORD = "fl-live-pass-7731";
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

async function mkUser(suffix: string, fields: { firstName?: string; lastName?: string; name?: string | null }, hash: string) {
  const user = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      firstName: fields.firstName ?? null,
      lastName: fields.lastName ?? null,
      name: fields.name ?? null,
      role: "USER",
      passwordHash: hash,
      preferredLocale: "ru",
      accounts: { create: { provider: "credentials", providerAccountId: `${TAG}_${suffix}`, type: "credentials" } },
    },
    select: { id: true },
  });
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId: user.id, expires: new Date(Date.now() + 864e5) },
  });
  return { id: user.id, token };
}

async function main() {
  const now = Date.now();
  const hash = await hashPassword(PASSWORD);
  const owner = await mkUser("owner", { name: "FL live owner" }, hash);
  const teacher = await mkUser("teacher", { firstName: "Ирина", lastName: "Ветрова" }, hash);
  // Ученица с именем в профиле: согласие ей показывать есть что.
  const anna = await mkUser("anna", { firstName: "Анна", lastName: "Петрова" }, hash);
  // Ученица без имени вовсе: переключателя согласия у неё быть не должно (правило BI).
  const nina = await mkUser("nina", { name: null }, hash);

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} s.r.o.`,
      displayName: `${TAG} студия`,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Prague",
      address: "Dlouhá 16, 11000 Prague, Czechia",
      description: "Временное предприятие живого прогона FL.",
      category: "wellness",
      timezone: "Europe/Prague",
      members: {
        create: [
          { userId: owner.id, role: "OWNER" },
          // Два согласия DD: членство плюс «может принимать заказы от имени компании».
          // Права на раздел `classes` у преподавателя нет вовсе — своё занятие он ведёт
          // по `slotManagedBy` (DI, дверь FI).
          { userId: teacher.id, role: "VIEWER", canActForCompany: true },
        ],
      },
    },
    select: { id: true },
  });

  await prisma.specialistProfile.create({
    data: {
      userId: teacher.id,
      enabled: true,
      skills: ["other"],
      headline: "Преподаватель хатха-йоги",
      zoneLat: 50.0881,
      zoneLon: 14.4221,
      zoneLabel: "центр Праги",
      radiusKm: 5,
      timezone: "Europe/Prague",
      availableNow: true,
    },
  });

  const point = await prisma.companyPoint.create({
    data: {
      companyId: company.id,
      type: "SALES_OFFICE",
      name: `${TAG} зал`,
      status: "APPROVED",
      lat: 50.0881,
      lon: 14.4221,
      countryCode: "CZ",
      city: "Prague",
      address: "Dlouhá 16, Prague",
      timezone: "Europe/Prague",
    },
    select: { id: true },
  });

  const product = await prisma.product.create({
    data: {
      slug: `${TAG}-hatha`,
      name: `${TAG} хатха-йога`,
      kind: "CLASS",
      category: "services",
      language: "ru",
      description: "Временный паспорт живого прогона FL.",
      createdByCompanyId: company.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
      photos: [{ url: "/uploads/products/fllive-stub.jpg", label: "кадр" }],
      attributes: [{ key: "bringWith", value: "Коврик и полотенце" }],
    },
    select: { id: true, slug: true },
  });

  const offer = await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: product.id,
      price: 18,
      currency: "EUR",
      unit: "place",
      status: "ACTIVE",
      cancelCutoffHours: 24,
    },
    select: { id: true },
  });

  async function slot(startsAt: Date, seats: number) {
    return prisma.classSlot.create({
      data: {
        offerId: offer.id,
        companyId: company.id,
        productId: product.id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 75 * MIN),
        timezone: "Europe/Prague",
        capacity: 8,
        bookedSeats: seats,
        pointId: point.id,
        online: false,
        instructorUserId: teacher.id,
        createdById: owner.id,
      },
      select: { id: true },
    });
  }

  // Занятие через три часа — рабочий лист преподавателя смотрим на нём.
  const today = await slot(new Date(now + 3 * 60 * MIN), 2);
  // Два прошедших, которые Анна посетила: счёт «посещено занятий у вас: 2».
  const past1 = await slot(new Date(now - 7 * DAY), 1);
  const past2 = await slot(new Date(now - 14 * DAY), 1);

  async function book(slotId: string, userId: string, status: "BOOKED" | "ATTENDED") {
    const token = generateTicketToken();
    const row = await prisma.classBooking.create({
      data: {
        slotId,
        userId,
        ticketHash: hashTicketToken(token),
        status,
        ...(status === "ATTENDED" ? { markedAt: new Date(now - DAY) } : {}),
      },
      select: { id: true },
    });
    return { id: row.id, ticket: token };
  }

  const annaToday = await book(today.id, anna.id, "BOOKED");
  const ninaToday = await book(today.id, nina.id, "BOOKED");
  await book(past1.id, anna.id, "ATTENDED");
  await book(past2.id, anna.id, "ATTENDED");

  console.log(
    JSON.stringify(
      {
        password: PASSWORD,
        company: company.id,
        product: product.slug,
        slots: { today: today.id, past1: past1.id, past2: past2.id },
        bookings: { anna: annaToday.id, nina: ninaToday.id },
        sessions: { owner: owner.token, teacher: teacher.token, anna: anna.token, nina: nina.token },
        users: { owner: owner.id, teacher: teacher.id, anna: anna.id, nina: nina.id },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
