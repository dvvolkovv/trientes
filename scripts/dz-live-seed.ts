/**
 * Посев временных данных для живого прогона слайса DZ (онлайн live: ссылка на
 * трансляцию, правило раскрытия, напоминание). Снимает `dz-live-clean.ts`.
 *
 *   npx tsx scripts/dz-live-seed.ts
 *
 * Своё предприятие: живую Sangita прогон только читает. Нужны разом пять состояний
 * раскрытия (рано, окно открыто, ссылки нет, занятие кончилось, не онлайн) и две записи,
 * которым пора напоминать: онлайн (письмо несёт ссылку) и очная (за два часа).
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";
import { generateTicketToken, hashTicketToken } from "../src/lib/classes/ticket";

const TAG = "dzlive";
const PASSWORD = "dz-live-pass-5190";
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
  const owner = await mkUser("owner", "DZ live owner", hash);
  const buyer = await mkUser("buyer", "DZ live buyer", hash);

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} s.r.o.`,
      displayName: `${TAG} студия`,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Prague",
      address: "Dlouhá 14, 11000 Prague, Czechia",
      description: "Временное предприятие живого прогона DZ.",
      category: "wellness",
      timezone: "Europe/Prague",
      members: { create: [{ userId: owner.id, role: "OWNER" }] },
    },
    select: { id: true },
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
      address: "Dlouhá 14, Prague",
      timezone: "Europe/Prague",
    },
    select: { id: true },
  });

  async function passport(slug: string, name: string) {
    const p = await prisma.product.create({
      data: {
        slug: `${TAG}-${slug}`,
        name: `${TAG} ${name}`,
        kind: "CLASS",
        category: "health",
        language: "ru",
        description: `Временный паспорт живого прогона DZ: ${name}.`,
        createdByCompanyId: company.id,
        publishedAt: new Date(),
        publishedById: owner.id,
        publishConsentVersion: "wpp-1",
        photos: [{ url: "/uploads/products/dzlive-stub.jpg", label: "кадр" }],
      },
      select: { id: true, slug: true },
    });
    return p;
  }

  // Занятие с живой комнатой: платформа названа, окно раскрытия 15 минут.
  const withRoom = await passport("online", "онлайн-йога");
  const offerWithRoom = await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: withRoom.id,
      price: 12,
      currency: "EUR",
      unit: "place",
      status: "ACTIVE",
      livePlatform: "zoom",
      liveUrl: "https://zoom.example/j/dzlive-room",
      liveOpensMin: 15,
    },
    select: { id: true },
  });

  // Занятие без ссылки вовсе: покупателю это сказано словами, а не молчанием.
  const noLink = await passport("nolink", "онлайн без ссылки");
  const offerNoLink = await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: noLink.id,
      price: 9,
      currency: "EUR",
      unit: "place",
      status: "ACTIVE",
      livePlatform: "other",
      livePlatformCustom: "Boomstream",
    },
    select: { id: true },
  });

  async function slot(opts: {
    offerId: string;
    productId: string;
    startsIn: number;
    online: boolean;
    capacity: number | null;
    liveUrl?: string | null;
    durationMin?: number;
  }) {
    const startsAt = new Date(now + opts.startsIn * MIN);
    return prisma.classSlot.create({
      data: {
        offerId: opts.offerId,
        companyId: company.id,
        productId: opts.productId,
        startsAt,
        endsAt: new Date(startsAt.getTime() + (opts.durationMin ?? 60) * MIN),
        timezone: "Europe/Prague",
        capacity: opts.capacity,
        pointId: opts.online ? null : point.id,
        online: opts.online,
        liveUrl: opts.liveUrl ?? null,
        createdById: owner.id,
      },
      select: { id: true, startsAt: true },
    });
  }

  // Пять состояний раскрытия разом.
  const early = await slot({ offerId: offerWithRoom.id, productId: withRoom.id, startsIn: 180, online: true, capacity: 20 });
  const open = await slot({ offerId: offerWithRoom.id, productId: withRoom.id, startsIn: 10, online: true, capacity: null });
  const ownLink = await slot({
    offerId: offerWithRoom.id,
    productId: withRoom.id,
    startsIn: 12,
    online: true,
    capacity: null,
    liveUrl: "https://meet.example/dzlive-own",
  });
  const ended = await slot({ offerId: offerWithRoom.id, productId: withRoom.id, startsIn: -180, online: true, capacity: 20 });
  const onsite = await slot({ offerId: offerWithRoom.id, productId: withRoom.id, startsIn: 100, online: false, capacity: 12 });
  const blank = await slot({ offerId: offerNoLink.id, productId: noLink.id, startsIn: 30, online: true, capacity: 10 });

  // Записи покупателя: по одной на каждое состояние. Токены билетов возвращаем, чтобы
  // прогон мог открыть страницу-предъявитель и убедиться, что ссылки там нет.
  const tickets: Record<string, string> = {};
  for (const [key, s] of Object.entries({ early, open, ownLink, ended, onsite, blank })) {
    const token = generateTicketToken();
    tickets[key] = token;
    await prisma.classBooking.create({
      data: {
        slotId: s.id,
        userId: buyer.id,
        ticketHash: hashTicketToken(token),
        status: "BOOKED",
      },
    });
    await prisma.classSlot.update({ where: { id: s.id }, data: { bookedSeats: { increment: 1 } } });
  }

  console.log(
    JSON.stringify(
      {
        company: company.id,
        point: point.id,
        products: { online: withRoom.slug, noLink: noLink.slug },
        slots: {
          early: early.id,
          open: open.id,
          ownLink: ownLink.id,
          ended: ended.id,
          onsite: onsite.id,
          blank: blank.id,
        },
        tickets,
        users: {
          owner: { id: owner.id, token: owner.token, username: `${TAG}_owner` },
          buyer: { id: buyer.id, token: buyer.token, username: `${TAG}_buyer` },
        },
        password: PASSWORD,
      },
      null,
      2,
    ),
  );
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
