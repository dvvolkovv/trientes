/**
 * Посев временных данных для живого прогона слайса DJ (абонемент: выпуск, код активации,
 * карточка с QR, списание посещений). Снимает `dj-live-clean.ts`.
 *
 *   npx tsx scripts/dj-live-seed.ts
 *
 * Своё предприятие: живую Sangita прогон только читает. Нужны разом — паспорт абонемента
 * с условиями (10 посещений, 60 дней), паспорт безлимита, паспорт занятия со слотом,
 * кассир (право `sales`), сотрудник с `classes` и сотрудник без него, покупатель и
 * полка, чтобы касса умела продать.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";

const TAG = "djlive";
const PASSWORD = "dj-live-pass-5521";

async function mkUser(suffix: string, name: string, hash: string, email?: string) {
  const user = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      name,
      email,
      firstName: suffix === "buyer" ? "Анна" : undefined,
      lastName: suffix === "buyer" ? "Петрова" : undefined,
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
  const hash = await hashPassword(PASSWORD);
  const owner = await mkUser("owner", "DJ live owner", hash);
  const cashier = await mkUser("cashier", "DJ live cashier", hash);
  const keeper = await mkUser("keeper", "DJ live keeper", hash);
  const buyer = await mkUser("buyer", "DJ live buyer", hash, `${TAG}.buyer@example.org`);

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
      description: "Временное предприятие живого прогона DJ.",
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
      lat: 50.0885,
      lon: 14.4225,
      countryCode: "CZ",
      city: "Prague",
      address: "Dlouhá 16, Prague",
      timezone: "Europe/Prague",
    },
    select: { id: true },
  });

  // Полка на точке: касса продаёт абонемент без остатка (у него нет единицы штук),
  // но полка нужна, чтобы форма кассы работала как у продавца.
  const shelf = await prisma.warehouse.create({
    data: { companyId: company.id, name: `${TAG} полка`, kind: "SHELF", pointId: point.id },
    select: { id: true },
  });

  // Кассир: право `sales` — им касса и выпускает абонемент. На расписание прав нет.
  const cashierRole = await prisma.companyTeamRole.create({
    data: { companyId: company.id, name: `${TAG} кассир`, permissions: { sales: "EDIT", products: "VIEW" } },
    select: { id: true },
  });
  await prisma.companyMember.create({
    data: { companyId: company.id, userId: cashier.id, role: "VIEWER", roleId: cashierRole.id },
  });

  // Кладовщик: ни `classes`, ни `sales` — ему абонементы не видны вовсе.
  const keeperRole = await prisma.companyTeamRole.create({
    data: { companyId: company.id, name: `${TAG} кладовщик`, permissions: { warehouses: "EDIT" } },
    select: { id: true },
  });
  await prisma.companyMember.create({
    data: { companyId: company.id, userId: keeper.id, role: "VIEWER", roleId: keeperRole.id },
  });

  const photos = [{ url: "/uploads/products/djlive-stub.jpg", label: "зал" }];
  const common = {
    category: "health",
    language: "ru",
    createdByCompanyId: company.id,
    publishedAt: new Date(),
    publishedById: owner.id,
    publishConsentVersion: "wpp-1",
    photos,
  };

  // Занятие, на которое ходят по абонементу.
  const hatha = await prisma.product.create({
    data: {
      ...common,
      slug: `${TAG}-hatha`,
      name: `${TAG} хатха-йога`,
      kind: "CLASS",
      description: "Временный паспорт живого прогона DJ: групповое занятие хатха-йогой, 60 минут.",
    },
    select: { id: true, slug: true },
  });
  const hathaOffer = await prisma.productOffer.create({
    data: { companyId: company.id, productId: hatha.id, price: 20, currency: "EUR", unit: "place", status: "ACTIVE" },
    select: { id: true },
  });

  // Второе занятие — чужое для сужённого абонемента: по нему списание должно отказать.
  const pilates = await prisma.product.create({
    data: {
      ...common,
      slug: `${TAG}-pilates`,
      name: `${TAG} пилатес`,
      kind: "CLASS",
      description: "Временный паспорт живого прогона DJ: пилатес, 55 минут, другое занятие.",
    },
    select: { id: true, slug: true },
  });
  const pilatesOffer = await prisma.productOffer.create({
    data: { companyId: company.id, productId: pilates.id, price: 22, currency: "EUR", unit: "place", status: "ACTIVE" },
    select: { id: true },
  });

  // Абонемент на 10 посещений, 60 дней, сужён до хатха-йоги.
  const pass10 = await prisma.product.create({
    data: {
      ...common,
      slug: `${TAG}-pass10`,
      name: `${TAG} абонемент на 10 занятий`,
      kind: "PASS",
      description:
        "Временный паспорт живого прогона DJ: абонемент на десять посещений хатха-йоги, срок шестьдесят дней с активации.",
      attributes: [
        { key: "visits", value: "10", unit: "visit" },
        { key: "validDays", value: "60", unit: "day" },
      ],
    },
    select: { id: true, slug: true },
  });
  await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: pass10.id,
      price: 150,
      currency: "EUR",
      unit: "visit",
      status: "ACTIVE",
      passVisits: 10,
      passValidDays: 60,
      passAppliesToProductId: hatha.id,
    },
  });

  // Безлимит на месяц: остатка у него нет вовсе, и это не ноль.
  const passMonth = await prisma.product.create({
    data: {
      ...common,
      slug: `${TAG}-passmonth`,
      name: `${TAG} безлимит на месяц`,
      kind: "PASS",
      description:
        "Временный паспорт живого прогона DJ: месяц безлимитных посещений любых занятий студии.",
      attributes: [{ key: "validDays", value: "30", unit: "day" }],
    },
    select: { id: true, slug: true },
  });
  await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: passMonth.id,
      price: 90,
      currency: "EUR",
      unit: "visit",
      status: "ACTIVE",
      passVisits: null,
      passValidDays: 30,
    },
  });

  // Слоты: один завтра (запись), один начавшийся (отметка прихода сразу).
  const tomorrow = new Date(Date.now() + 864e5);
  tomorrow.setUTCHours(17, 0, 0, 0);
  const started = new Date(Date.now() - 30 * 60_000);
  const slots = await Promise.all([
    prisma.classSlot.create({
      data: {
        offerId: hathaOffer.id,
        companyId: company.id,
        productId: hatha.id,
        startsAt: tomorrow,
        endsAt: new Date(tomorrow.getTime() + 60 * 60_000),
        timezone: "Europe/Prague",
        capacity: 12,
        pointId: point.id,
        createdById: owner.id,
      },
      select: { id: true },
    }),
    prisma.classSlot.create({
      data: {
        offerId: pilatesOffer.id,
        companyId: company.id,
        productId: pilates.id,
        startsAt: started,
        endsAt: new Date(started.getTime() + 55 * 60_000),
        timezone: "Europe/Prague",
        capacity: 10,
        pointId: point.id,
        createdById: owner.id,
      },
      select: { id: true },
    }),
  ]);

  console.log(
    JSON.stringify(
      {
        company: company.id,
        point: point.id,
        shelf: shelf.id,
        products: {
          class: hatha.slug,
          otherClass: pilates.slug,
          pass10: pass10.slug,
          passMonth: passMonth.slug,
        },
        slots: { tomorrowHatha: slots[0].id, startedPilates: slots[1].id },
        users: {
          owner: { id: owner.id, token: owner.token, username: `${TAG}_owner` },
          cashier: { id: cashier.id, token: cashier.token, username: `${TAG}_cashier` },
          keeper: { id: keeper.id, token: keeper.token, username: `${TAG}_keeper` },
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
