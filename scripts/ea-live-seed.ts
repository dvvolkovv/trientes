/**
 * Посев временных данных для живого прогона слайса EA (исключения серии, лист ожидания,
 * срок отмены). Снимает `ea-live-clean.ts`.
 *
 *   npx tsx scripts/ea-live-seed.ts
 *
 * Своё предприятие: живую Sangita прогон только читает. Нужны разом: заполненное занятие
 * (под лист ожидания), занятие со сроком отмены в прошлом (поздняя отмена), серия на
 * период (исключения) и три покупателя — записанный и двое ждущих.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";
import { generateTicketToken, hashTicketToken } from "../src/lib/classes/ticket";

const TAG = "ealive";
const PASSWORD = "ea-live-pass-7731";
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

/** День в поясе Праги, `YYYY-MM-DD`, со сдвигом на N дней. */
function pragueDay(offsetDays: number): string {
  const at = new Date(Date.now() + offsetDays * 864e5);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

async function main() {
  const now = Date.now();
  const hash = await hashPassword(PASSWORD);
  const owner = await mkUser("owner", "EA live owner", hash);
  const buyerA = await mkUser("buyera", "Анна Ждущая", hash);
  const buyerB = await mkUser("buyerb", "Борис Ждущий", hash);
  const buyerC = await mkUser("buyerc", "Вера Ждущая", hash);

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
      description: "Временное предприятие живого прогона EA.",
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
    return prisma.product.create({
      data: {
        slug: `${TAG}-${slug}`,
        name: `${TAG} ${name}`,
        kind: "CLASS",
        category: "health",
        language: "ru",
        description: `Временный паспорт живого прогона EA: ${name}.`,
        createdByCompanyId: company.id,
        publishedAt: new Date(),
        publishedById: owner.id,
        publishConsentVersion: "wpp-1",
        photos: [{ url: "/uploads/products/ealive-stub.jpg", label: "кадр" }],
      },
      select: { id: true, slug: true },
    });
  }

  // Занятие с живым сроком отмены: 24 часа до начала плюс правила словами.
  const hatha = await passport("hatha", "хатха-йога");
  const offerHatha = await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: hatha.id,
      price: 18,
      currency: "EUR",
      unit: "place",
      status: "ACTIVE",
      cancelCutoffHours: 24,
      cancelPolicy: "Отмена позже чем за сутки — занятие списывается с абонемента.",
    },
    select: { id: true },
  });

  async function slot(opts: { startsIn: number; capacity: number | null; productId: string; offerId: string }) {
    const startsAt = new Date(now + opts.startsIn * MIN);
    return prisma.classSlot.create({
      data: {
        offerId: opts.offerId,
        companyId: company.id,
        productId: opts.productId,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 60 * MIN),
        timezone: "Europe/Prague",
        capacity: opts.capacity,
        pointId: point.id,
        online: false,
        createdById: owner.id,
      },
      select: { id: true, startsAt: true },
    });
  }

  // Заполненное занятие под лист ожидания: одно место, оно занято покупателем A. Начало
  // через два дня, то есть отмена записи ещё своевременна (срок — сутки).
  const full = await slot({ startsIn: 2 * 24 * 60, capacity: 1, productId: hatha.id, offerId: offerHatha.id });
  const ticketA = generateTicketToken();
  await prisma.classBooking.create({
    data: { slotId: full.id, userId: buyerA.id, ticketHash: hashTicketToken(ticketA), status: "BOOKED" },
  });
  await prisma.classSlot.update({ where: { id: full.id }, data: { bookedSeats: 1 } });

  // Занятие через два часа при сроке отмены в сутки: любая отмена тут поздняя.
  const soon = await slot({ startsIn: 120, capacity: 5, productId: hatha.id, offerId: offerHatha.id });
  const ticketLate = generateTicketToken();
  await prisma.classBooking.create({
    data: { slotId: soon.id, userId: buyerB.id, ticketHash: hashTicketToken(ticketLate), status: "BOOKED" },
  });
  await prisma.classSlot.update({ where: { id: soon.id }, data: { bookedSeats: 1 } });

  // Серия под исключения периода: шесть занятий подряд, начиная с седьмого дня, и у
  // третьего из них есть запись — проверяем, что весть уходит одна на человека.
  const from = pragueDay(7);
  const to = pragueDay(12);
  const series: string[] = [];
  for (let i = 7; i <= 12; i += 1) {
    const s = await slot({ startsIn: i * 24 * 60 + 9 * 60, capacity: 8, productId: hatha.id, offerId: offerHatha.id });
    series.push(s.id);
  }
  for (const id of series.slice(0, 2)) {
    const tk = generateTicketToken();
    await prisma.classBooking.create({
      data: { slotId: id, userId: buyerC.id, ticketHash: hashTicketToken(tk), status: "BOOKED" },
    });
    await prisma.classSlot.update({ where: { id }, data: { bookedSeats: { increment: 1 } } });
  }
  // И одно занятие **вне** периода: оно обязано остаться живым.
  const outside = await slot({ startsIn: 20 * 24 * 60, capacity: 8, productId: hatha.id, offerId: offerHatha.id });

  console.log(
    JSON.stringify(
      {
        password: PASSWORD,
        company: company.id,
        point: point.id,
        product: hatha.slug,
        productId: hatha.id,
        slots: { full: full.id, soon: soon.id, outside: outside.id, series },
        range: { from, to },
        tokens: { owner: owner.token, buyerA: buyerA.token, buyerB: buyerB.token, buyerC: buyerC.token },
        users: { owner: owner.id, buyerA: buyerA.id, buyerB: buyerB.id, buyerC: buyerC.id },
        tickets: { a: ticketA, late: ticketLate },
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
