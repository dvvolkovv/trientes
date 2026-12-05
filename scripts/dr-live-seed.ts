/**
 * Посев временных данных для живого прогона слайса DR (налог в предложении и чеке).
 * Снимает `dr-live-clean.ts`.
 *
 *   npx tsx scripts/dr-live-seed.ts
 *
 * Своё предприятие: живая Sangita прогон только читает. Нужны разом — плательщик НДС с
 * налоговым номером, две позиции с разными ставками (20 % и 10 %) и одна без ставки
 * вовсе, бухгалтер с правом `reports` и полка, чтобы касса умела продать.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";

const TAG = "drlive";
const PASSWORD = "dr-live-pass-7731";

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
  const owner = await mkUser("owner", "DR live owner", hash);
  const accountant = await mkUser("acc", "DR live accountant", hash);

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} GmbH`,
      displayName: `${TAG} магазин`,
      status: "APPROVED",
      countryCode: "AT",
      country: "Austria",
      city: "Vienna",
      address: "Fleischmarkt 1, 1010 Vienna, Austria",
      description: "Временное предприятие живого прогона DR.",
      category: "shop",
      timezone: "Europe/Vienna",
      taxNumber: "ATU00000000",
      // Режим ставим не сразу: прогон начинается с «не названо», чтобы видеть, что чек
      // о налоге молчит, и только потом включает плательщика.
      taxRegime: "UNSPECIFIED",
      members: { create: [{ userId: owner.id, role: "OWNER" }] },
    },
    select: { id: true },
  });

  const point = await prisma.companyPoint.create({
    data: {
      companyId: company.id,
      type: "SHOP",
      name: `${TAG} точка`,
      status: "APPROVED",
      lat: 48.2102,
      lon: 16.3762,
      countryCode: "AT",
      city: "Vienna",
      address: "Fleischmarkt 1, Vienna",
      timezone: "Europe/Vienna",
    },
    select: { id: true },
  });

  const shelf = await prisma.warehouse.create({
    data: { companyId: company.id, name: `${TAG} полка`, kind: "SHELF", pointId: point.id },
    select: { id: true },
  });

  // Бухгалтер: право `reports` — им он смотрит сводку и выгружает файл (слайс CL).
  const accRole = await prisma.companyTeamRole.create({
    data: { companyId: company.id, name: `${TAG} бухгалтер`, permissions: { reports: "EDIT", sales: "VIEW" } },
    select: { id: true },
  });
  await prisma.companyMember.create({
    data: { companyId: company.id, userId: accountant.id, role: "VIEWER", roleId: accRole.id },
  });

  const common = {
    category: "food",
    language: "ru",
    createdByCompanyId: company.id,
    publishedAt: new Date(),
    publishedById: owner.id,
    publishConsentVersion: "wpp-1",
    photos: [{ url: "/uploads/products/drlive-stub.jpg", label: "товар" }],
  };

  // Стандартная ставка 20 % (Австрия) — цена 120, то есть база 100 и налог 20.
  const tea = await prisma.product.create({
    data: {
      ...common,
      slug: `${TAG}-tea`,
      name: `${TAG} чай`,
      kind: "GOODS",
      description: "Временный паспорт живого прогона DR: чай в упаковке, стандартная ставка налога.",
    },
    select: { id: true, slug: true },
  });
  await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: tea.id,
      price: 120,
      currency: "EUR",
      unit: "pcs",
      taxPercent: 20,
      status: "ACTIVE",
    },
  });
  await prisma.stockBalance.create({ data: { warehouseId: shelf.id, productId: tea.id, qty: 10 } });
  await prisma.stockMovement.create({
    data: {
      companyId: company.id,
      productId: tea.id,
      toWarehouseId: shelf.id,
      kind: "RECEIPT",
      status: "DONE",
      qty: 10,
      note: "посев прогона DR",
    },
  });

  // Сниженная ставка 10 % (Австрия, продукты) — цена 11, база 10, налог 1.
  const milk = await prisma.product.create({
    data: {
      ...common,
      slug: `${TAG}-milk`,
      name: `${TAG} молоко`,
      kind: "GOODS",
      description: "Временный паспорт живого прогона DR: молоко, сниженная ставка налога.",
    },
    select: { id: true, slug: true },
  });
  await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: milk.id,
      price: 11,
      currency: "EUR",
      unit: "pcs",
      taxPercent: 10,
      status: "ACTIVE",
    },
  });
  await prisma.stockBalance.create({ data: { warehouseId: shelf.id, productId: milk.id, qty: 20 } });
  await prisma.stockMovement.create({
    data: {
      companyId: company.id,
      productId: milk.id,
      toWarehouseId: shelf.id,
      kind: "RECEIPT",
      status: "DONE",
      qty: 20,
      note: "посев прогона DR",
    },
  });

  // Услуга без ставки вовсе: в разбивку она не попадает, в сумму чека входит.
  const lesson = await prisma.product.create({
    data: {
      ...common,
      category: "services",
      slug: `${TAG}-service`,
      name: `${TAG} доставка`,
      kind: "SERVICE",
      description: "Временный паспорт живого прогона DR: услуга доставки, ставка налога не указана.",
    },
    select: { id: true, slug: true },
  });
  await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: lesson.id,
      price: 9,
      currency: "EUR",
      unit: "service",
      status: "ACTIVE",
    },
  });

  console.log(
    JSON.stringify(
      {
        companyId: company.id,
        pointId: point.id,
        shelfId: shelf.id,
        ownerToken: owner.token,
        accountantToken: accountant.token,
        products: { tea: tea.slug, milk: milk.slug, service: lesson.slug },
        password: PASSWORD,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
