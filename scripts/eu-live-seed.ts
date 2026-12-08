/**
 * Посев живого прогона слайса EU (акция продавца по предложению, ТЗ WPP 25):
 * продавец с двумя точками и двумя полками, маркетолог с правом на цену, кассир,
 * покупатель, опубликованный паспорт с ценой, второй паспорт для подсказки «залежалось»
 * и политика паспорта с пределом скидки.
 *
 * Уборка — `scripts/eu-live-clean.ts`. Живые записи не трогаем: прогон идёт на своём.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

const TAG = "eulive";

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5) },
  });
  return token;
}

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "EU владелец", preferredLocale: "ru", role: "USER" },
  });
  const marketer = await prisma.user.create({
    data: { username: `${TAG}_marketer`, name: "EU маркетолог", preferredLocale: "ru", role: "USER" },
  });
  const keeper = await prisma.user.create({
    data: { username: `${TAG}_keeper`, name: "EU кладовщик", preferredLocale: "ru", role: "USER" },
  });
  const buyer = await prisma.user.create({
    data: { username: `${TAG}_buyer`, name: "EU покупатель", preferredLocale: "ru", role: "USER" },
  });

  const co = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} shop GmbH`,
      displayName: `${TAG} лавка`,
      country: "AT",
      countryCode: "AT",
      city: "Wien",
      status: "APPROVED",
      timezone: "Europe/Vienna",
      taxRegime: "VAT",
      taxNumber: "ATU00000000",
      cashbackBasePercent: 1,
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });

  // Маркетолог: цена и акции, но не склады. Кассир: касса и товары, цену не ставит —
  // на нём видно, что акцию заводит право `pricing`, а не «работа в магазине».
  const marketerRole = await prisma.companyTeamRole.create({
    data: {
      companyId: co.id,
      name: `${TAG} маркетолог`,
      permissions: { pricing: "EDIT", products: "VIEW", promos: "EDIT" } as never,
    },
  });
  const cashierRole = await prisma.companyTeamRole.create({
    data: {
      companyId: co.id,
      name: `${TAG} кассир`,
      permissions: { sales: "EDIT", products: "VIEW", warehouses: "VIEW" } as never,
    },
  });
  await prisma.companyMember.create({
    data: { companyId: co.id, userId: marketer.id, role: "VIEWER", roleId: marketerRole.id },
  });
  await prisma.companyMember.create({
    data: { companyId: co.id, userId: keeper.id, role: "VIEWER", roleId: cashierRole.id },
  });

  // Политика паспорта с пределом скидки: по ней видно, что предел производителя
  // отвергает запуск вслух и называет число.
  const policy = await prisma.policyTemplate.create({
    data: {
      companyId: co.id,
      name: `${TAG} политика`,
      settings: { saleDiscountMax: 15, cashbackMin: 1, cashbackMax: 10 } as never,
      version: 1,
    },
  });

  const product = await prisma.product.create({
    data: {
      slug: `${TAG}-tea`,
      name: `${TAG} чай`,
      kind: "GOODS",
      category: "food",
      language: "ru",
      description:
        "Чай листовой. Описание набрано ради живого прогона акций продавца и будет убрано вместе с записью.",
      photos: [{ url: `/uploads/products/${co.id}/eulivetea.jpg` }] as never,
      createdByCompanyId: co.id,
      ownerCompanyId: co.id,
      policyId: policy.id,
      policyVersion: 1,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
  });

  const stale = await prisma.product.create({
    data: {
      slug: `${TAG}-jam`,
      name: `${TAG} варенье`,
      kind: "GOODS",
      category: "food",
      language: "ru",
      description:
        "Варенье. Паспорт набран ради подсказки «залежалось» в живом прогоне и будет убран вместе с записью.",
      photos: [{ url: `/uploads/products/${co.id}/eulivejam.jpg` }] as never,
      createdByCompanyId: co.id,
      ownerCompanyId: co.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
  });

  await prisma.productOffer.create({
    data: {
      companyId: co.id,
      productId: product.id,
      price: 20,
      currency: "EUR",
      unit: "pcs",
      taxPercent: 20,
      cashbackPercent: 3,
      sellCountries: ["AT"],
      sellChannels: ["OFFLINE"],
    },
  });
  await prisma.productOffer.create({
    data: {
      companyId: co.id,
      productId: stale.id,
      price: 8,
      currency: "EUR",
      unit: "pcs",
      sellCountries: ["AT"],
      sellChannels: ["OFFLINE"],
    },
  });

  const point = await prisma.companyPoint.create({
    data: {
      companyId: co.id,
      name: `${TAG} точка Вена`,
      type: "SHOP",
      status: "APPROVED",
      lat: 48.2082,
      lon: 16.3738,
      city: "Wien",
      countryCode: "AT",
      timezone: "Europe/Vienna",
    },
  });
  const point2 = await prisma.companyPoint.create({
    data: {
      companyId: co.id,
      name: `${TAG} точка Грац`,
      type: "SHOP",
      status: "APPROVED",
      lat: 47.0707,
      lon: 15.4395,
      city: "Graz",
      countryCode: "AT",
      timezone: "Europe/Vienna",
    },
  });
  const shelf = await prisma.warehouse.create({
    data: { companyId: co.id, kind: "SHELF", name: `${TAG} полка Вена`, pointId: point.id, countryCode: "AT" },
  });
  const shelf2 = await prisma.warehouse.create({
    data: { companyId: co.id, kind: "SHELF", name: `${TAG} полка Грац`, pointId: point2.id, countryCode: "AT" },
  });
  for (const w of [shelf, shelf2]) {
    for (const pid of [product.id, stale.id]) {
      await prisma.stockBalance.create({ data: { warehouseId: w.id, productId: pid, qty: 10 } });
      await prisma.stockMovement.create({
        data: {
          companyId: co.id,
          productId: pid,
          kind: "RECEIPT",
          status: "DONE",
          qty: 10,
          toWarehouseId: w.id,
          note: "посев живого прогона EU",
        },
      });
    }
  }

  console.log(
    JSON.stringify(
      {
        companyId: co.id,
        productId: product.id,
        slug: product.slug,
        staleProductId: stale.id,
        shelfId: shelf.id,
        shelf2Id: shelf2.id,
        pointId: point.id,
        point2Id: point2.id,
        policyId: policy.id,
        owner: { username: owner.username, token: await session(owner.id) },
        marketer: { username: marketer.username, token: await session(marketer.id) },
        keeper: { username: keeper.username, token: await session(keeper.id) },
        buyer: { username: buyer.username, token: await session(buyer.id) },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
