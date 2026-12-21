/**
 * Посев живого прогона слайса HR (подарок билета и абонемента). Снимает `hr-live-clean.ts`.
 *
 *   npx tsx scripts/hr-live-seed.ts
 *
 * Своё предприятие: живые карточки прогон только читает. Объекты закрывают все состояния,
 * которые правило обязано различать: живой билет, билет на абонементе, начавшееся занятие,
 * нетронутый абонемент, использованный и непередаваемый по слову продавца.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";
import { generateTicketToken, hashTicketToken } from "../src/lib/classes/ticket";
import { hashPassToken, passTokenFor, generateActivationCode, hashActivationCode, activationPrefix } from "../src/lib/passes/code";

const TAG = "hrlive";
const PASSWORD = "hr-live-pass-7731";
const MIN = 60_000;

async function mkUser(suffix: string, fields: { firstName?: string; lastName?: string; name?: string | null; email?: string }, hash: string) {
  const user = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      firstName: fields.firstName ?? null,
      lastName: fields.lastName ?? null,
      name: fields.name ?? null,
      email: fields.email ?? null,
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
  const owner = await mkUser("owner", { name: "HR live owner" }, hash);
  const giver = await mkUser("giver", { firstName: "Мария", lastName: "Соколова" }, hash);
  const friend = await mkUser("friend", { firstName: "Иван", lastName: "Крылов" }, hash);
  const other = await mkUser("other", { name: "HR live stranger" }, hash);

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
      description: "Временное предприятие живого прогона HR.",
      category: "wellness",
      timezone: "Europe/Prague",
      passSeq: 0,
      members: { create: [{ userId: owner.id, role: "OWNER" }] },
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

  async function mkProduct(slug: string, name: string, kind: "CLASS" | "PASS", attributes?: unknown) {
    return prisma.product.create({
      data: {
        slug: `${TAG}-${slug}`,
        name,
        kind,
        category: "services",
        language: "ru",
        description: "Временный паспорт живого прогона HR.",
        createdByCompanyId: studio.id,
        publishedAt: new Date(),
        publishedById: owner.id,
        photos: [{ url: "/uploads/products/hrlive-stub.jpg", label: "кадр" }],
        publishConsentVersion: "wpp-1",
        ...(attributes ? { attributes: attributes as never } : {}),
      },
      select: { id: true, slug: true },
    });
  }

  const yoga = await mkProduct("hatha", `${TAG} хатха-йога`, "CLASS");
  const passFree = await mkProduct("pass10", `${TAG} абонемент 10`, "PASS");
  // Продавец заявил «не передаётся» — подарок такого абонемента мы не делаем (разбор DJ).
  const passLocked = await mkProduct("pass-locked", `${TAG} именной абонемент`, "PASS", [
    { key: "transferable", value: "no" },
  ]);

  async function mkOffer(productId: string, unit: string, price: number) {
    return prisma.productOffer.create({
      data: {
        companyId: studio.id,
        productId,
        price,
        currency: "EUR",
        unit,
        status: "ACTIVE",
        cancelCutoffHours: 24,
      },
      select: { id: true },
    });
  }

  const classOffer = await mkOffer(yoga.id, "place", 25);
  await mkOffer(passFree.id, "visit", 180);
  await mkOffer(passLocked.id, "visit", 200);

  async function slot(startsAt: Date) {
    return prisma.classSlot.create({
      data: {
        offerId: classOffer.id,
        companyId: studio.id,
        productId: yoga.id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 75 * MIN),
        timezone: "Europe/Prague",
        capacity: 10,
        bookedSeats: 0,
        pointId: hall.id,
        online: false,
        createdById: owner.id,
      },
      select: { id: true },
    });
  }

  // Завтра — живой билет, который дарится; через двадцать минут — уже нельзя (занятие
  // началось бы раньше срока подарка); послезавтра — билет, покрытый абонементом.
  const tomorrow = await slot(new Date(now + 26 * 60 * MIN));
  const started = await slot(new Date(now - 10 * MIN));
  const covered = await slot(new Date(now + 50 * 60 * MIN));

  async function book(args: { slotId: string; userId: string; paid: boolean }) {
    const token = generateTicketToken();
    const row = await prisma.classBooking.create({
      data: {
        slotId: args.slotId,
        userId: args.userId,
        ticketHash: hashTicketToken(token),
        status: "BOOKED",
        nameSharedAt: new Date(),
        payMethod: args.paid ? "ONLINE" : "CASH",
        payAmount: 25,
        payCurrency: "EUR",
        paidAt: args.paid ? new Date(now - 300 * MIN) : null,
      },
      select: { id: true },
    });
    return { id: row.id, ticket: token };
  }

  const giftable = await book({ slotId: tomorrow.id, userId: giver.id, paid: true });
  // Оплата на входе: получателю надо увидеть сумму доплаты на странице подарка.
  const cashBooking = await book({ slotId: covered.id, userId: giver.id, paid: false });
  const late = await book({ slotId: started.id, userId: giver.id, paid: true });

  async function mkPass(productId: string, args: { used: number; holder: string | null }) {
    const code = generateActivationCode();
    const seq = await prisma.company.update({
      where: { id: studio.id },
      data: { passSeq: { increment: 1 } },
      select: { passSeq: true },
    });
    const row = await prisma.pass.create({
      data: {
        companyId: studio.id,
        number: seq.passSeq,
        productId,
        totalVisits: 10,
        usedVisits: args.used,
        validDays: 180,
        activationHash: hashActivationCode(code),
        activationPrefix: activationPrefix(code),
        activationExpiresAt: new Date(now + 365 * 24 * 60 * MIN),
        holderUserId: args.holder,
        activatedAt: args.holder ? new Date(now - 48 * 60 * MIN) : null,
        expiresAt: args.holder ? new Date(now + 180 * 24 * 60 * MIN) : null,
        status: args.holder ? "ACTIVE" : "ISSUED",
        tokenHash: "pending",
        issuedById: owner.id,
      },
      select: { id: true },
    });
    await prisma.pass.update({
      where: { id: row.id },
      data: { tokenHash: hashPassToken(passTokenFor(row.id, 1)) },
    });
    return { id: row.id, code, token: passTokenFor(row.id, 1) };
  }

  const freshPass = await mkPass(passFree.id, { used: 0, holder: giver.id });
  const usedPass = await mkPass(passFree.id, { used: 3, holder: giver.id });
  const lockedPass = await mkPass(passLocked.id, { used: 0, holder: giver.id });
  const notActivated = await mkPass(passFree.id, { used: 0, holder: null });

  // Билет, покрытый абонементом: посещение списано с абонемента дарителя, и дарить такой
  // билет нельзя — получатель ходил бы по чужому абонементу.
  await prisma.passVisit.create({
    data: { passId: usedPass.id, bookingId: cashBooking.id, slotId: covered.id, markedById: owner.id },
  });

  await prisma.classSlot.update({ where: { id: tomorrow.id }, data: { bookedSeats: 1 } });
  await prisma.classSlot.update({ where: { id: covered.id }, data: { bookedSeats: 1 } });
  await prisma.classSlot.update({ where: { id: started.id }, data: { bookedSeats: 1 } });

  console.log(
    JSON.stringify(
      {
        password: PASSWORD,
        company: studio.id,
        sessions: { owner: owner.token, giver: giver.token, friend: friend.token, other: other.token },
        users: { giver: giver.id, friend: friend.id, other: other.id, friendUsername: `${TAG}_friend` },
        bookings: { giftable: giftable.id, coveredByPass: cashBooking.id, started: late.id },
        passes: {
          fresh: freshPass.id,
          used: usedPass.id,
          locked: lockedPass.id,
          notActivated: notActivated.id,
          freshToken: freshPass.token,
        },
        slots: { tomorrow: tomorrow.id, covered: covered.id, started: started.id },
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
