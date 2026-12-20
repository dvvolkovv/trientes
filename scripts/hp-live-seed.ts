/**
 * Посев живого прогона слайса HP (сканер QR у двери). Снимает `hp-live-clean.ts`.
 *
 *   npx tsx scripts/hp-live-seed.ts
 *
 * Своё предприятие: живую Sangita прогон только читает. Записи закрывают все состояния
 * оплаты (онлайн оплачено, наличные ждут, абонемент), плюс билет **другого занятия** той
 * же студии и билет **чужой студии** — их сканер обязан различать своими словами.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";
import { generateTicketToken, hashTicketToken } from "../src/lib/classes/ticket";

const TAG = "hplive";
const PASSWORD = "hp-live-pass-7731";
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
  await prisma.session.create({ data: { sessionToken: token, userId: user.id, expires: new Date(Date.now() + 864e5) } });
  return { id: user.id, token };
}

async function main() {
  const now = Date.now();
  const hash = await hashPassword(PASSWORD);
  const owner = await mkUser("owner", { name: "HP live owner" }, hash);
  // Преподаватель **без права на раздел**: своё занятие он ведёт по `slotManagedBy` (BF).
  const teacher = await mkUser("teacher", { firstName: "Ирина", lastName: "Ветрова" }, hash);
  const anna = await mkUser("anna", { firstName: "Анна", lastName: "Петрова" }, hash);
  const boris = await mkUser("boris", { name: null }, hash);
  const clara = await mkUser("clara", { firstName: "Клара", lastName: "Новак" }, hash);
  const stranger = await mkUser("stranger", { name: "HP live stranger" }, hash);

  async function company(suffix: string, displayName: string, withTeacher: boolean, ownerId: string) {
    return prisma.company.create({
      data: {
        ownerUserId: ownerId,
        legalName: `${TAG}-${suffix} s.r.o.`,
        displayName,
        status: "APPROVED",
        countryCode: "CZ",
        country: "Czechia",
        city: "Prague",
        address: "Dlouhá 16, 11000 Prague, Czechia",
        description: "Временное предприятие живого прогона HP.",
        category: "wellness",
        timezone: "Europe/Prague",
        members: {
          create: [
            { userId: ownerId, role: "OWNER" },
            ...(withTeacher ? [{ userId: teacher.id, role: "VIEWER" as const, canActForCompany: true }] : []),
          ],
        },
      },
      select: { id: true },
    });
  }

  const studio = await company("studio", `${TAG} студия`, true, owner.id);
  const rival = await company("rival", `${TAG} соседняя студия`, false, stranger.id);

  async function point(companyId: string, name: string) {
    return prisma.companyPoint.create({
      data: {
        companyId,
        type: "SALES_OFFICE",
        name,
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
  }
  const hall = await point(studio.id, `${TAG} зал`);
  const rivalHall = await point(rival.id, `${TAG} чужой зал`);

  async function product(companyId: string, slug: string, name: string, ownerId: string) {
    return prisma.product.create({
      data: {
        slug,
        name,
        kind: "CLASS",
        category: "services",
        language: "ru",
        description: "Временный паспорт живого прогона HP.",
        createdByCompanyId: companyId,
        publishedAt: new Date(),
        publishedById: ownerId,
        publishConsentVersion: "wpp-1",
        photos: [{ url: "/uploads/products/hplive-stub.jpg", label: "кадр" }],
      },
      select: { id: true, slug: true },
    });
  }
  const yoga = await product(studio.id, `${TAG}-hatha`, `${TAG} хатха-йога`, owner.id);
  const rivalYoga = await product(rival.id, `${TAG}-rival`, `${TAG} чужая йога`, stranger.id);

  async function offer(companyId: string, productId: string) {
    return prisma.productOffer.create({
      data: {
        companyId,
        productId,
        price: 25,
        currency: "EUR",
        unit: "place",
        status: "ACTIVE",
        cancelCutoffHours: 24,
      },
      select: { id: true },
    });
  }
  const studioOffer = await offer(studio.id, yoga.id);
  const rivalOffer = await offer(rival.id, rivalYoga.id);

  async function slot(args: {
    companyId: string;
    offerId: string;
    productId: string;
    pointId: string;
    startsAt: Date;
    instructor?: string;
    ownerId: string;
  }) {
    return prisma.classSlot.create({
      data: {
        offerId: args.offerId,
        companyId: args.companyId,
        productId: args.productId,
        startsAt: args.startsAt,
        endsAt: new Date(args.startsAt.getTime() + 75 * MIN),
        timezone: "Europe/Prague",
        capacity: 10,
        bookedSeats: 0,
        pointId: args.pointId,
        online: false,
        instructorUserId: args.instructor ?? null,
        createdById: args.ownerId,
      },
      select: { id: true },
    });
  }

  // Занятие через полчаса: окно отметки открыто (ATTENDANCE_OPENS_MIN = 60).
  const today = await slot({
    companyId: studio.id,
    offerId: studioOffer.id,
    productId: yoga.id,
    pointId: hall.id,
    startsAt: new Date(now + 30 * MIN),
    instructor: teacher.id,
    ownerId: owner.id,
  });
  // Завтрашнее — билет на него сканер обязан отличить словами («другое занятие»).
  const tomorrow = await slot({
    companyId: studio.id,
    offerId: studioOffer.id,
    productId: yoga.id,
    pointId: hall.id,
    startsAt: new Date(now + DAY),
    instructor: teacher.id,
    ownerId: owner.id,
  });
  // Занятие, которое преподаватель **не** ведёт: чужой слот ему не виден вовсе (BF).
  const notMine = await slot({
    companyId: studio.id,
    offerId: studioOffer.id,
    productId: yoga.id,
    pointId: hall.id,
    startsAt: new Date(now + 2 * DAY),
    ownerId: owner.id,
  });
  const rivalSlot = await slot({
    companyId: rival.id,
    offerId: rivalOffer.id,
    productId: rivalYoga.id,
    pointId: rivalHall.id,
    startsAt: new Date(now + 30 * MIN),
    ownerId: stranger.id,
  });

  async function book(args: {
    slotId: string;
    userId: string;
    pay: "ONLINE_PAID" | "CASH" | "PASS" | "NONE";
    status?: "BOOKED" | "CANCELLED";
  }) {
    const token = generateTicketToken();
    const row = await prisma.classBooking.create({
      data: {
        slotId: args.slotId,
        userId: args.userId,
        ticketHash: hashTicketToken(token),
        status: args.status ?? "BOOKED",
        nameSharedAt: args.userId === anna.id ? new Date() : null,
        ...(args.pay === "ONLINE_PAID"
          ? { payMethod: "ONLINE" as const, payAmount: 25, payCurrency: "EUR", paidAt: new Date(now - 60 * MIN) }
          : {}),
        ...(args.pay === "CASH" ? { payMethod: "CASH" as const, payAmount: 25, payCurrency: "EUR" } : {}),
        ...(args.pay === "PASS" ? { payMethod: "PASS" as const } : {}),
      },
      select: { id: true },
    });
    return { id: row.id, ticket: token };
  }

  const paid = await book({ slotId: today.id, userId: anna.id, pay: "ONLINE_PAID" });
  const cash = await book({ slotId: today.id, userId: boris.id, pay: "CASH" });
  const pass = await book({ slotId: today.id, userId: clara.id, pay: "PASS" });
  const cancelled = await book({ slotId: today.id, userId: stranger.id, pay: "CASH", status: "CANCELLED" });
  const other = await book({ slotId: tomorrow.id, userId: anna.id, pay: "ONLINE_PAID" });
  const foreign = await book({ slotId: rivalSlot.id, userId: stranger.id, pay: "ONLINE_PAID" });
  await prisma.classSlot.update({ where: { id: today.id }, data: { bookedSeats: 3 } });
  await prisma.classSlot.update({ where: { id: tomorrow.id }, data: { bookedSeats: 1 } });
  await prisma.classSlot.update({ where: { id: rivalSlot.id }, data: { bookedSeats: 1 } });

  console.log(
    JSON.stringify(
      {
        password: PASSWORD,
        companies: { studio: studio.id, rival: rival.id },
        slots: { today: today.id, tomorrow: tomorrow.id, notMine: notMine.id, rival: rivalSlot.id },
        sessions: { owner: owner.token, teacher: teacher.token, anna: anna.token, stranger: stranger.token },
        tickets: {
          paid: paid.ticket,
          cash: cash.ticket,
          pass: pass.ticket,
          cancelled: cancelled.ticket,
          otherSlot: other.ticket,
          otherCompany: foreign.ticket,
        },
        bookings: { paid: paid.id, cash: cash.id, pass: pass.id },
      },
      null,
      2,
    ),
  );
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
