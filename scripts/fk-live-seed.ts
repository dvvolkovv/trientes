/**
 * Посев живого прогона слайса FK (личная нитка с преподавателем, решение D2).
 * Снимает `fk-live-clean.ts`.
 *
 *   npx tsx scripts/fk-live-seed.ts
 *
 * Своё предприятие: живую Sangita прогон только читает. Записи заведены на все состояния
 * двери разом — будущая, прошедшая в окне, прошедшая за окном, отменённая, на снятом
 * занятии и на занятии **безымянного** преподавателя (профиля нет, значит имя не назвать).
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";
import { generateTicketToken, hashTicketToken } from "../src/lib/classes/ticket";

const TAG = "fklive";
const PASSWORD = "fk-live-pass-4417";
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

async function mkUser(suffix: string, name: string, hash: string) {
  const user = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      name,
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
  const owner = await mkUser("owner", "FK live owner", hash);
  const teacher = await mkUser("teacher", "Ирина Ветрова", hash);
  const other = await mkUser("other", "Олег Без Профиля", hash);
  const buyer = await mkUser("buyer", "Анна Ученица", hash);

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
      description: "Временное предприятие живого прогона FK.",
      category: "wellness",
      timezone: "Europe/Prague",
      members: {
        create: [
          { userId: owner.id, role: "OWNER" },
          // Два согласия DD: членство плюс флаг «может принимать заказы от имени
          // компании». У второго преподавателя флаг тот же, но профиля нет — имя не
          // названо, и двери быть не должно.
          { userId: teacher.id, role: "VIEWER", canActForCompany: true },
          { userId: other.id, role: "VIEWER", canActForCompany: true },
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

  async function passport(slug: string, name: string) {
    return prisma.product.create({
      data: {
        slug,
        name,
        kind: "CLASS",
        category: "services",
        language: "ru",
        description: "Временный паспорт живого прогона FK.",
        createdByCompanyId: company.id,
        publishedAt: new Date(),
        publishedById: owner.id,
        publishConsentVersion: "wpp-1",
        photos: [{ url: "/uploads/products/fklive-stub.jpg", label: "кадр" }],
        attributes: [{ key: "bringWith", value: "Коврик и полотенце" }],
      },
      select: { id: true, slug: true },
    });
  }

  const hatha = await passport(`${TAG}-hatha`, `${TAG} хатха-йога`);
  const pilates = await passport(`${TAG}-pilates`, `${TAG} пилатес`);

  async function offerFor(productId: string) {
    return prisma.productOffer.create({
      data: {
        companyId: company.id,
        productId,
        price: 18,
        currency: "EUR",
        unit: "place",
        status: "ACTIVE",
        cancelCutoffHours: 24,
      },
      select: { id: true },
    });
  }

  const hathaOffer = await offerFor(hatha.id);
  const pilatesOffer = await offerFor(pilates.id);

  async function slot(opts: {
    productId: string;
    offerId: string;
    instructorUserId: string;
    startsAt: Date;
    cancelled?: boolean;
    seats?: number;
  }) {
    return prisma.classSlot.create({
      data: {
        offerId: opts.offerId,
        companyId: company.id,
        productId: opts.productId,
        startsAt: opts.startsAt,
        endsAt: new Date(opts.startsAt.getTime() + 75 * MIN),
        timezone: "Europe/Prague",
        capacity: 8,
        bookedSeats: opts.seats ?? 1,
        pointId: point.id,
        online: false,
        instructorUserId: opts.instructorUserId,
        createdById: owner.id,
        ...(opts.cancelled
          ? { status: "CANCELLED" as const, cancelReason: "зал закрыт на ремонт" }
          : {}),
      },
      select: { id: true },
    });
  }

  const slots = {
    // Будущее занятие названного преподавателя — дверь открыта.
    future: await slot({ productId: hatha.id, offerId: hathaOffer.id, instructorUserId: teacher.id, startsAt: new Date(now + 2 * DAY) }),
    // Прошедшее два дня назад — дверь ещё открыта (окно 30 дней).
    recent: await slot({ productId: hatha.id, offerId: hathaOffer.id, instructorUserId: teacher.id, startsAt: new Date(now - 2 * DAY) }),
    // Прошедшее сорок дней назад — окно закрыто.
    old: await slot({ productId: hatha.id, offerId: hathaOffer.id, instructorUserId: teacher.id, startsAt: new Date(now - 40 * DAY) }),
    // Запись отменена человеком.
    cancelledBooking: await slot({ productId: hatha.id, offerId: hathaOffer.id, instructorUserId: teacher.id, startsAt: new Date(now + 5 * DAY), seats: 0 }),
    // Занятие снято студией.
    cancelledSlot: await slot({ productId: hatha.id, offerId: hathaOffer.id, instructorUserId: teacher.id, startsAt: new Date(now + 6 * DAY), cancelled: true }),
    // Преподаватель без профиля — имя не названо.
    nameless: await slot({ productId: pilates.id, offerId: pilatesOffer.id, instructorUserId: other.id, startsAt: new Date(now + 3 * DAY) }),
  };

  const tickets: Record<string, string> = {};
  const bookings: Record<string, string> = {};
  async function book(key: keyof typeof slots, status: "BOOKED" | "ATTENDED" | "CANCELLED") {
    const token = generateTicketToken();
    tickets[key] = token;
    const row = await prisma.classBooking.create({
      data: {
        slotId: slots[key].id,
        userId: buyer.id,
        ticketHash: hashTicketToken(token),
        status,
        ...(status === "ATTENDED" ? { markedAt: new Date(now - 2 * DAY + 80 * MIN) } : {}),
        ...(status === "CANCELLED" ? { cancelledAt: new Date(now - MIN), lateCancel: false } : {}),
      },
      select: { id: true },
    });
    bookings[key] = row.id;
  }

  await book("future", "BOOKED");
  await book("recent", "ATTENDED");
  await book("old", "ATTENDED");
  await book("cancelledBooking", "CANCELLED");
  await book("cancelledSlot", "BOOKED");
  await book("nameless", "BOOKED");

  console.log(
    JSON.stringify(
      {
        password: PASSWORD,
        company: company.id,
        passports: { hatha: hatha.slug, pilates: pilates.slug },
        slots: Object.fromEntries(Object.entries(slots).map(([k, v]) => [k, v.id])),
        bookings,
        tickets,
        tokens: { owner: owner.token, teacher: teacher.token, other: other.token, buyer: buyer.token },
        users: { owner: owner.id, teacher: teacher.id, other: other.id, buyer: buyer.id },
      },
      null,
      1,
    ),
  );
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
