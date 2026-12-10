/**
 * Посев живого прогона слайса FJ (оценка преподавателя — вторая ось отзыва).
 * Снимает `fj-live-clean.ts`.
 *
 *   npx tsx scripts/fj-live-seed.ts
 *
 * Своё предприятие: живую Sangita прогон только читает. Нужны разом два занятия —
 * одно ведёт преподаватель **с двумя согласиями** (профиль специалиста включён,
 * предприятие включило «может принимать заказы от имени компании»), другое — человек
 * **без профиля**: у первого шкала оценки есть, у второго её нет вовсе.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";
import { generateTicketToken, hashTicketToken } from "../src/lib/classes/ticket";

const TAG = "fjlive";
const PASSWORD = "fj-live-pass-7731";
const MIN = 60_000;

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
  const owner = await mkUser("owner", "FJ live owner", hash);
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
      description: "Временное предприятие живого прогона FJ.",
      category: "wellness",
      timezone: "Europe/Prague",
      members: {
        create: [
          { userId: owner.id, role: "OWNER" },
          // Два согласия DD: членство плюс флаг «может принимать заказы от имени
          // компании». У второго преподавателя флаг тот же, но профиля нет — значит
          // имя не названо, и шкалы быть не должно.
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
        description: "Временный паспорт живого прогона FJ.",
        createdByCompanyId: company.id,
        publishedAt: new Date(),
        publishedById: owner.id,
        publishConsentVersion: "wpp-1",
        photos: [{ url: "/uploads/products/fjlive-stub.jpg", label: "кадр" }],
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

  async function pastSlot(productId: string, offerId: string, instructorUserId: string) {
    const startsAt = new Date(now - 2 * 24 * 60 * MIN);
    return prisma.classSlot.create({
      data: {
        offerId,
        companyId: company.id,
        productId,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 75 * MIN),
        timezone: "Europe/Prague",
        capacity: 8,
        bookedSeats: 1,
        pointId: point.id,
        online: false,
        instructorUserId,
        createdById: owner.id,
      },
      select: { id: true },
    });
  }

  const hathaOffer = await offerFor(hatha.id);
  const pilatesOffer = await offerFor(pilates.id);
  const hathaSlot = await pastSlot(hatha.id, hathaOffer.id, teacher.id);
  const pilatesSlot = await pastSlot(pilates.id, pilatesOffer.id, other.id);

  const tickets: Record<string, string> = {};
  for (const [key, slotId] of [
    ["hatha", hathaSlot.id],
    ["pilates", pilatesSlot.id],
  ] as const) {
    const token = generateTicketToken();
    tickets[key] = token;
    await prisma.classBooking.create({
      data: {
        slotId,
        userId: buyer.id,
        ticketHash: hashTicketToken(token),
        status: "ATTENDED",
        markedAt: new Date(now - 2 * 24 * 60 * MIN + 80 * MIN),
      },
    });
  }

  console.log(
    JSON.stringify(
      {
        password: PASSWORD,
        company: company.id,
        passports: { hatha: hatha.slug, pilates: pilates.slug },
        slots: { hatha: hathaSlot.id, pilates: pilatesSlot.id },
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
