/**
 * Посев живого прогона слайса GZ (рабочий лист преподавателя, решение B2).
 * Снимает `gz-live-clean.ts`.
 *
 *   npx tsx scripts/gz-live-seed.ts
 *
 * Своё предприятие: живую Sangita прогон только читает. Две ученицы — **с именем** в
 * профиле и **без имени** (у второй переключателя согласия быть не должно); у первой два
 * посещённых занятия, чтобы проверить счёт «посещено занятий».
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";
import { generateTicketToken, hashTicketToken } from "../src/lib/classes/ticket";

const TAG = "gzlive";
const PASSWORD = "gz-live-pass-8841";
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

async function mkUser(
  suffix: string,
  fields: { firstName?: string; lastName?: string; name?: string | null; email?: string | null; phone?: string | null },
  hash: string,
) {
  const user = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      email: fields.email ?? null,
      phone: fields.phone ?? null,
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
  const anna = await mkUser(
    "anna",
    { firstName: "Анна", lastName: "Петрова", email: "gzlive.anna@example.org", phone: "+43 660 123 45 67" },
    hash,
  );
  // Ученица без имени в профиле (в списке группы она — `@логин`), но с телефоном:
  // просьба о контактах к ней осмысленна, а согласие ей есть что дать.
  const nina = await mkUser("nina", { name: null, phone: "+43 660 987 65 43" }, hash);
  // Третий ученик: контакты **открыты** студии (путь 2 макета).
  const olga = await mkUser(
    "olga",
    { firstName: "Ольга", lastName: "Кузнецова", email: "gzlive.olga@example.org", phone: null },
    hash,
  );
  // Четвёртый: ни телефона, ни почты в профиле — просить нечего (правило BI).
  const petr = await mkUser("petr", { name: null }, hash);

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
      description: "Временное предприятие живого прогона GZ.",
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
      description: "Временный паспорт живого прогона GZ.",
      createdByCompanyId: company.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
      photos: [{ url: "/uploads/products/gzlive-stub.jpg", label: "кадр" }],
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
  const olgaToday = await book(today.id, olga.id, "BOOKED");
  const petrToday = await book(today.id, petr.id, "BOOKED");
  await book(past1.id, anna.id, "ATTENDED");
  await book(past2.id, anna.id, "ATTENDED");
  await prisma.classSlot.update({ where: { id: today.id }, data: { bookedSeats: 4 } });

  // Ольга уже открыла студии телефон и почту (путь 2), у Нины просьба ушла вчера (путь 3).
  await prisma.studentContactShare.create({
    data: { companyId: company.id, studentUserId: olga.id, sharedAt: new Date(now - DAY) },
  });
  await prisma.studentContactShare.create({
    data: {
      companyId: company.id,
      studentUserId: nina.id,
      requestedAt: new Date(now - DAY - 60 * MIN),
      requestedById: teacher.id,
    },
  });
  // Анна дала согласие показывать имя — список группы покажет его вместо `@логина`.
  await prisma.classBooking.update({ where: { id: annaToday.id }, data: { nameSharedAt: new Date() } });

  console.log(
    JSON.stringify(
      {
        password: PASSWORD,
        company: company.id,
        product: product.slug,
        slots: { today: today.id, past1: past1.id, past2: past2.id },
        bookings: { anna: annaToday.id, nina: ninaToday.id, olga: olgaToday.id, petr: petrToday.id },
        sessions: {
          owner: owner.token,
          teacher: teacher.token,
          anna: anna.token,
          nina: nina.token,
          olga: olga.token,
          petr: petr.token,
        },
        users: { owner: owner.id, teacher: teacher.id, anna: anna.id, nina: nina.id, olga: olga.id, petr: petr.id },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
