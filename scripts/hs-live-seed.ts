/**
 * Посев живого прогона слайса HS (домашнее задание после занятия). Снимает `hs-live-clean.ts`.
 *
 *   npx tsx scripts/hs-live-seed.ts
 *
 * Своё предприятие: живые карточки прогон только читает. Объекты закрывают состояния,
 * которые правила обязаны различать: пришедший, не пришедший (задание ему можно) и
 * отменённая запись (нельзя); преподаватель **без права на раздел** ведёт своё занятие.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";
import { generateTicketToken, hashTicketToken } from "../src/lib/classes/ticket";

const TAG = "hslive";
const PASSWORD = "hs-live-pass-4412";
const MIN = 60_000;

async function mkUser(
  suffix: string,
  fields: { firstName?: string; lastName?: string; name?: string | null },
  hash: string,
) {
  const user = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      firstName: fields.firstName ?? null,
      lastName: fields.lastName ?? null,
      name: fields.name ?? null,
      role: "USER",
      passwordHash: hash,
      preferredLocale: "ru",
      accounts: {
        create: { provider: "credentials", providerAccountId: `${TAG}_${suffix}`, type: "credentials" },
      },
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
  const owner = await mkUser("owner", { name: "HS live owner" }, hash);
  const teacher = await mkUser("teacher", { firstName: "Ирина", lastName: "Ветрова" }, hash);
  const anna = await mkUser("anna", { firstName: "Анна", lastName: "Петрова" }, hash);
  const boris = await mkUser("boris", { firstName: "Борис", lastName: "Зайцев" }, hash);
  const gone = await mkUser("gone", { firstName: "Пётр", lastName: "Уехавший" }, hash);
  const stranger = await mkUser("stranger", { name: "HS live stranger" }, hash);

  const studio = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG}-studio s.r.o.`,
      displayName: `${TAG} студия`,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Prague",
      address: "Dlouhá 20, 11000 Prague, Czechia",
      description: "Временное предприятие живого прогона HS.",
      category: "wellness",
      timezone: "Europe/Prague",
      activities: ["classes"],
      members: {
        create: [
          { userId: owner.id, role: "OWNER" },
          // Преподаватель **без права на раздел**: своё занятие он ведёт по назначению
          // (правило BF), и задание обязано работать у него тоже.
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
      lon: 14.4225,
      countryCode: "CZ",
      city: "Prague",
      address: "Dlouhá 20, Prague",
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
      description: "Временный паспорт живого прогона HS.",
      createdByCompanyId: studio.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      photos: [{ url: "/uploads/products/hslive-stub.jpg", label: "кадр" }],
      publishConsentVersion: "wpp-1",
    },
    select: { id: true },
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

  // Прошедшее занятие: после него и дают задание.
  const past = await prisma.classSlot.create({
    data: {
      offerId: offer.id,
      companyId: studio.id,
      productId: yoga.id,
      startsAt: new Date(now - 3 * 60 * MIN),
      endsAt: new Date(now - 105 * MIN),
      timezone: "Europe/Prague",
      capacity: 10,
      bookedSeats: 3,
      pointId: hall.id,
      online: false,
      createdById: owner.id,
      instructorUserId: teacher.id,
    },
    select: { id: true },
  });

  async function book(userId: string, status: "ATTENDED" | "NO_SHOW" | "CANCELLED") {
    const token = generateTicketToken();
    const row = await prisma.classBooking.create({
      data: {
        slotId: past.id,
        userId,
        ticketHash: hashTicketToken(token),
        status,
        nameSharedAt: new Date(),
        markedAt: status === "ATTENDED" ? new Date(now - 160 * MIN) : null,
        markedById: status === "ATTENDED" ? teacher.id : null,
        payMethod: "ONLINE",
        payAmount: 25,
        payCurrency: "EUR",
        paidAt: new Date(now - 24 * 60 * MIN),
      },
      select: { id: true },
    });
    return row.id;
  }

  const annaBooking = await book(anna.id, "ATTENDED");
  // Не пришедший: задание ему **можно** — это поручение, а не утверждение о факте.
  const borisBooking = await book(boris.id, "NO_SHOW");
  // Отменённая запись: задания не получает (та же граница, что у двери нитки FK).
  const goneBooking = await book(gone.id, "CANCELLED");

  console.log(
    JSON.stringify(
      {
        password: PASSWORD,
        companyId: studio.id,
        slotId: past.id,
        productId: yoga.id,
        bookings: { anna: annaBooking, boris: borisBooking, gone: goneBooking },
        sessions: {
          owner: owner.token,
          teacher: teacher.token,
          anna: anna.token,
          boris: boris.token,
          stranger: stranger.token,
        },
        users: { owner: owner.id, teacher: teacher.id, anna: anna.id, boris: boris.id, stranger: stranger.id },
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
