/**
 * Посев живого прогона слайса FI (дверь преподавателя, «что взять с собой», календарь,
 * пометка «по занятию»). Снимает `fi-live-clean.ts`.
 *
 *   npx tsx scripts/fi-live-seed.ts
 *
 * Своё предприятие: живую Sangita прогон только читает. Нужны разом: занятие с
 * характеристикой `bringWith` **у модели** (чтобы проверить наследование вида),
 * назначенный инструктор без права `classes`, кладовщик без своей работы и покупатель с
 * двумя записями — будущей и прошедшей.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";
import { generateTicketToken, hashTicketToken } from "../src/lib/classes/ticket";

const TAG = "filive";
const PASSWORD = "fi-live-pass-4412";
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
  const owner = await mkUser("owner", "FI live owner", hash);
  const teacher = await mkUser("teacher", "Ирина Преподаватель", hash);
  const keeper = await mkUser("keeper", "Кирилл Кладовщик", hash);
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
      address: "Dlouhá 14, 11000 Prague, Czechia",
      description: "Временное предприятие живого прогона FI.",
      category: "wellness",
      timezone: "Europe/Prague",
      members: { create: [{ userId: owner.id, role: "OWNER" }] },
    },
    select: { id: true },
  });

  // Роль без права на занятия: ею живут и преподаватель, и кладовщик. Преподаватель
  // видит плитку только из-за назначенного занятия — это и проверяет прогон.
  const role = await prisma.companyTeamRole.create({
    data: { companyId: company.id, name: "Без занятий", permissions: { products: "VIEW" } },
    select: { id: true },
  });
  await prisma.companyMember.createMany({
    data: [
      { companyId: company.id, userId: teacher.id, role: "VIEWER", roleId: role.id },
      { companyId: company.id, userId: keeper.id, role: "VIEWER", roleId: role.id },
    ],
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

  // Модель с «что взять с собой» и вид без своих характеристик: вид обязан унаследовать
  // список целиком (правило DT), иначе человек не увидит коврик.
  const model = await prisma.product.create({
    data: {
      slug: `${TAG}-hatha`,
      name: `${TAG} хатха-йога`,
      kind: "CLASS",
      category: "services",
      language: "ru",
      description: "Временный паспорт живого прогона FI: модель занятия.",
      createdByCompanyId: company.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
      photos: [{ url: "/uploads/products/filive-stub.jpg", label: "кадр" }],
      attributes: [
        { key: "bringWith", value: "Коврик, полотенце и бутылка воды" },
        { key: "level", value: "beginner" },
      ],
    },
    select: { id: true, slug: true },
  });

  const variant = await prisma.product.create({
    data: {
      slug: `${TAG}-hatha-onsite`,
      name: `${TAG} хатха-йога · В студии`,
      kind: "CLASS",
      category: "services",
      language: "ru",
      description: "",
      parentId: model.id,
      createdByCompanyId: company.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
      variantValues: [{ key: "format", value: "onsite" }],
    },
    select: { id: true, slug: true },
  });

  const offer = await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: variant.id,
      price: 18,
      currency: "EUR",
      unit: "place",
      status: "ACTIVE",
      cancelCutoffHours: 24,
      cancelPolicy: "Отмена позже чем за сутки — занятие считается проведённым.",
    },
    select: { id: true },
  });

  async function slot(startsIn: number, instructorUserId: string | null) {
    const startsAt = new Date(now + startsIn * MIN);
    return prisma.classSlot.create({
      data: {
        offerId: offer.id,
        companyId: company.id,
        productId: variant.id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 75 * MIN),
        timezone: "Europe/Prague",
        capacity: 8,
        pointId: point.id,
        online: false,
        instructorUserId,
        createdById: owner.id,
      },
      select: { id: true, startsAt: true },
    });
  }

  // Будущее занятие ведёт преподаватель, прошедшее — тоже он: история принадлежит ему.
  const future = await slot(3 * 24 * 60, teacher.id);
  const past = await slot(-2 * 24 * 60, teacher.id);

  const ticketFuture = generateTicketToken();
  await prisma.classBooking.create({
    data: { slotId: future.id, userId: buyer.id, ticketHash: hashTicketToken(ticketFuture), status: "BOOKED" },
  });
  const ticketPast = generateTicketToken();
  await prisma.classBooking.create({
    data: { slotId: past.id, userId: buyer.id, ticketHash: hashTicketToken(ticketPast), status: "ATTENDED", markedAt: new Date(now - 2 * 24 * 60 * MIN + 80 * MIN) },
  });
  await prisma.classSlot.update({ where: { id: future.id }, data: { bookedSeats: 1 } });
  await prisma.classSlot.update({ where: { id: past.id }, data: { bookedSeats: 1 } });

  console.log(
    JSON.stringify(
      {
        password: PASSWORD,
        company: company.id,
        point: point.id,
        model: model.slug,
        variant: variant.slug,
        slots: { future: future.id, past: past.id },
        tickets: { future: ticketFuture, past: ticketPast },
        tokens: { owner: owner.token, teacher: teacher.token, keeper: keeper.token, buyer: buyer.token },
        users: { owner: owner.id, teacher: teacher.id, keeper: keeper.id, buyer: buyer.id },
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
