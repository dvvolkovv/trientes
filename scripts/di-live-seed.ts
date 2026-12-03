/**
 * Посев временных данных для живого прогона слайса DI (расписание занятий, ёмкость,
 * запись, билет). Снимает `di-live-clean.ts`.
 *
 *   npx tsx scripts/di-live-seed.ts
 *
 * Своё предприятие: живую Sangita прогон только читает — менять её расписание ради
 * проверки нельзя. Нужны разом: занятие с публичным паспортом и ценой, зал с поясом,
 * инструктор с двумя согласиями (профиль специалиста + «может работать от имени
 * компании»), сотрудник с правом `classes` и сотрудник без него, двое покупателей.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";

const TAG = "dilive";
const PASSWORD = "di-live-pass-4417";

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
  const hash = await hashPassword(PASSWORD);
  const owner = await mkUser("owner", "DI live owner", hash);
  const instructor = await mkUser("teacher", "DI live teacher", hash);
  const keeper = await mkUser("keeper", "DI live keeper", hash);
  const buyer = await mkUser("buyer", "DI live buyer", hash);
  const buyer2 = await mkUser("buyer2", "DI live second buyer", hash);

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
      description: "Временное предприятие живого прогона DI.",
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
  // Вторая точка — для участка: сотрудник одной точки не должен видеть чужой зал.
  const point2 = await prisma.companyPoint.create({
    data: {
      companyId: company.id,
      type: "SALES_OFFICE",
      name: `${TAG} второй зал`,
      status: "APPROVED",
      lat: 50.0901,
      lon: 14.4001,
      countryCode: "CZ",
      city: "Prague",
      address: "Jindřišská 2, Prague",
      timezone: "Europe/Prague",
    },
    select: { id: true },
  });

  // Инструктор: член команды, профиль специалиста включён, отметка компании стоит —
  // только тогда его имя названо покупателю (правило DD).
  await prisma.companyMember.create({
    data: { companyId: company.id, userId: instructor.id, role: "VIEWER", canActForCompany: true },
  });
  await prisma.specialistProfile.create({
    data: {
      userId: instructor.id,
      enabled: true,
      availableNow: true,
      skills: ["tutor"],
      zoneLabel: "центр Праги",
      zoneLat: 50.0881,
      zoneLon: 14.4221,
      radiusKm: 5,
      timezone: "Europe/Prague",
      about: "Временный профиль живого прогона DI.",
    },
  });

  // Кладовщик: право на склады есть, на расписание — нет вовсе.
  const keeperRole = await prisma.companyTeamRole.create({
    data: {
      companyId: company.id,
      name: `${TAG} кладовщик`,
      permissions: { warehouses: "EDIT", products: "VIEW" },
    },
    select: { id: true },
  });
  await prisma.companyMember.create({
    data: { companyId: company.id, userId: keeper.id, role: "VIEWER", roleId: keeperRole.id },
  });

  // Паспорт занятия: тип CLASS, опубликован (черновик наружу не идёт — правило DH).
  const hatha = await prisma.product.create({
    data: {
      slug: `${TAG}-hatha`,
      name: `${TAG} хатха-йога`,
      kind: "CLASS",
      category: "health",
      language: "ru",
      description:
        "Временный паспорт живого прогона DI: групповое занятие хатха-йогой на 60 минут.",
      createdByCompanyId: company.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
      photos: [{ url: "/uploads/products/dilive-stub.jpg", label: "зал" }],
    },
    select: { id: true, slug: true },
  });
  await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: hatha.id,
      price: 20,
      currency: "EUR",
      unit: "place",
      status: "ACTIVE",
    },
  });

  // Второй паспорт — обычный товар: форма расписания не должна его предлагать.
  const mat = await prisma.product.create({
    data: {
      slug: `${TAG}-mat`,
      name: `${TAG} коврик`,
      kind: "GOODS",
      category: "health",
      language: "ru",
      description: "Временный товар живого прогона DI — чтобы проверить, что расписания у него нет.",
      createdByCompanyId: company.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
      photos: [{ url: "/uploads/products/dilive-stub.jpg" }],
    },
    select: { id: true, slug: true },
  });
  await prisma.productOffer.create({
    data: { companyId: company.id, productId: mat.id, price: 30, currency: "EUR", unit: "pcs", status: "ACTIVE" },
  });

  console.log(
    JSON.stringify(
      {
        company: company.id,
        points: { hall: point.id, second: point2.id },
        products: { class: hatha.slug, goods: mat.slug },
        users: {
          owner: { id: owner.id, token: owner.token, username: `${TAG}_owner` },
          teacher: { id: instructor.id, token: instructor.token, username: `${TAG}_teacher` },
          keeper: { id: keeper.id, token: keeper.token, username: `${TAG}_keeper` },
          buyer: { id: buyer.id, token: buyer.token, username: `${TAG}_buyer` },
          buyer2: { id: buyer2.id, token: buyer2.token, username: `${TAG}_buyer2` },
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
