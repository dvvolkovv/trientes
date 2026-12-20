/**
 * Посев живого прогона слайса HQ (после занятия: благодарность и похвала).
 * Снимает `hq-live-clean.ts`.
 *
 *   npx tsx scripts/hq-live-seed.ts
 *
 * Своё предприятие: живую Sangita прогон только читает. Записи закрывают все состояния,
 * которые правило обязано различать: приход отмечен, неявка, отметок не вели вовсе — и
 * благодарность уходит **только** первому.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";
import { generateTicketToken, hashTicketToken } from "../src/lib/classes/ticket";

const TAG = "hqlive";
const PASSWORD = "hq-live-pass-5512";
const MIN = 60_000;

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
  const owner = await mkUser("owner", { name: "HQ live owner" }, hash);
  // Преподаватель **без права на раздел**: своё занятие он ведёт по `slotManagedBy` (BF).
  const teacher = await mkUser("teacher", { firstName: "Ирина", lastName: "Ветрова" }, hash);
  const anna = await mkUser("anna", { firstName: "Анна", lastName: "Петрова" }, hash);
  const boris = await mkUser("boris", { name: null }, hash);
  const clara = await mkUser("clara", { firstName: "Клара", lastName: "Новак" }, hash);

  const studio = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG}-studio s.r.o.`,
      displayName: `${TAG} студия`,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Prague",
      address: "Dlouhá 16, 11000 Prague, Czechia",
      description: "Временное предприятие живого прогона HQ.",
      category: "wellness",
      timezone: "Europe/Prague",
      members: {
        create: [
          { userId: owner.id, role: "OWNER" },
          { userId: teacher.id, role: "VIEWER", canActForCompany: true },
        ],
      },
    },
    select: { id: true },
  });

  const hall = await prisma.companyPoint.create({
    data: {
      companyId: studio.id,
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

  const yoga = await prisma.product.create({
    data: {
      slug: `${TAG}-hatha`,
      name: `${TAG} хатха-йога`,
      kind: "CLASS",
      category: "services",
      language: "ru",
      description: "Временный паспорт живого прогона HQ.",
      createdByCompanyId: studio.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      photos: [{ url: "/uploads/products/hqlive-stub.jpg", label: "кадр" }],
      publishConsentVersion: "wpp-1",
    },
    select: { id: true, slug: true },
  });

  const offer = await prisma.productOffer.create({
    data: {
      companyId: studio.id,
      productId: yoga.id,
      price: 25,
      currency: "EUR",
      unit: "place",
      status: "ACTIVE",
      cancelCutoffHours: 24,
    },
    select: { id: true },
  });

  async function slot(startsAt: Date, instructor: string | null) {
    return prisma.classSlot.create({
      data: {
        offerId: offer.id,
        companyId: studio.id,
        productId: yoga.id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 75 * MIN),
        timezone: "Europe/Prague",
        capacity: 10,
        bookedSeats: 0,
        pointId: hall.id,
        online: false,
        instructorUserId: instructor,
        createdById: owner.id,
      },
      select: { id: true },
    });
  }

  // Занятие кончилось полтора часа назад: благодарность уже «созрела» (час после конца).
  const past = await slot(new Date(now - 165 * MIN), teacher.id);
  // Занятие через полчаса: окно отметки прихода открыто (ATTENDANCE_OPENS_MIN = 60), на
  // нём преподаватель живьём отмечает приход и ставит похвалу.
  const today = await slot(new Date(now + 30 * MIN), teacher.id);
  // Занятие, кончившееся двадцать минут назад: благодарность ещё не созрела (ждёт часа),
  // и на нём проверяется ветка «похвала уходит **внутри** благодарности».
  const recent = await slot(new Date(now - 95 * MIN), teacher.id);

  async function book(args: {
    slotId: string;
    userId: string;
    status: "BOOKED" | "ATTENDED" | "NO_SHOW";
    named?: boolean;
  }) {
    const token = generateTicketToken();
    const row = await prisma.classBooking.create({
      data: {
        slotId: args.slotId,
        userId: args.userId,
        ticketHash: hashTicketToken(token),
        status: args.status,
        nameSharedAt: args.named ? new Date() : null,
        payMethod: "ONLINE",
        payAmount: 25,
        payCurrency: "EUR",
        paidAt: new Date(now - 300 * MIN),
        ...(args.status === "ATTENDED" || args.status === "NO_SHOW"
          ? { markedAt: new Date(now - 150 * MIN), markedById: teacher.id }
          : {}),
      },
      select: { id: true },
    });
    return { id: row.id, ticket: token };
  }

  const attended = await book({ slotId: past.id, userId: anna.id, status: "ATTENDED", named: true });
  const noShow = await book({ slotId: past.id, userId: boris.id, status: "NO_SHOW" });
  const unmarked = await book({ slotId: past.id, userId: clara.id, status: "BOOKED" });
  const coming = await book({ slotId: today.id, userId: anna.id, status: "BOOKED", named: true });
  const fresh = await book({ slotId: recent.id, userId: clara.id, status: "ATTENDED", named: true });
  await prisma.classSlot.update({ where: { id: past.id }, data: { bookedSeats: 3 } });
  await prisma.classSlot.update({ where: { id: today.id }, data: { bookedSeats: 1 } });
  await prisma.classSlot.update({ where: { id: recent.id }, data: { bookedSeats: 1 } });

  console.log(
    JSON.stringify(
      {
        password: PASSWORD,
        company: studio.id,
        product: yoga.slug,
        slots: { past: past.id, today: today.id, recent: recent.id },
        sessions: { owner: owner.token, teacher: teacher.token, anna: anna.token, clara: clara.token },
        bookings: {
          attended: attended.id,
          noShow: noShow.id,
          unmarked: unmarked.id,
          coming: coming.id,
          fresh: fresh.id,
        },
        tickets: { attended: attended.ticket, coming: coming.ticket },
        users: { anna: anna.id, boris: boris.id, clara: clara.id },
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
