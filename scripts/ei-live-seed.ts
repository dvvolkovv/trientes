/**
 * Посев живого прогона слайса EI (цены и условия по странам, ТЗ WPP 12.5):
 * продавец из Австрии с объявленными странами AT/DE/GB, конкурент, продающий только в
 * Германию, опубликованный паспорт, две полки в разных странах и покупатель.
 *
 * Уборка — `scripts/ei-live-clean.ts`. Живые записи не трогаем: прогон идёт на своём.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

const TAG = "eilive";

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5) },
  });
  return token;
}

async function main() {
  const seller = await prisma.user.create({
    data: { username: `${TAG}_seller`, name: "EI продавец", preferredLocale: "ru", role: "USER" },
  });
  const rival = await prisma.user.create({
    data: { username: `${TAG}_rival`, name: "EI сосед", preferredLocale: "ru", role: "USER" },
  });
  const buyer = await prisma.user.create({
    data: { username: `${TAG}_buyer`, name: "EI покупатель", preferredLocale: "ru", role: "USER" },
  });

  const co = await prisma.company.create({
    data: {
      ownerUserId: seller.id,
      legalName: `${TAG} shop GmbH`,
      displayName: `${TAG} лавка`,
      country: "AT",
      countryCode: "AT",
      city: "Wien",
      status: "APPROVED",
      timezone: "Europe/Vienna",
      // Плательщик НДС — иначе поля ставки налога в форме нет вовсе (правило DR).
      taxRegime: "VAT",
      taxNumber: "ATU00000000",
      cashbackBasePercent: 1,
      members: { create: { userId: seller.id, role: "OWNER" } },
    },
  });

  const rivalCo = await prisma.company.create({
    data: {
      ownerUserId: rival.id,
      legalName: `${TAG} neighbour GmbH`,
      displayName: `${TAG} сосед`,
      country: "DE",
      countryCode: "DE",
      city: "Berlin",
      status: "APPROVED",
      timezone: "Europe/Berlin",
      members: { create: { userId: rival.id, role: "OWNER" } },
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
        "Чай листовой. Описание набрано ради живого прогона условий по странам и будет убрано вместе с записью.",
      photos: [{ url: `/uploads/products/${co.id}/eilivetea.jpg` }] as never,
      createdByCompanyId: co.id,
      ownerCompanyId: co.id,
      publishedAt: new Date(),
      publishedById: seller.id,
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
      sellCountries: ["AT", "DE", "GB"],
      sellChannels: ["OFFLINE", "ONLINE"],
    },
  });
  // Сосед продаёт только в Германию: на этом видно порядок строк по выбранной стране.
  await prisma.productOffer.create({
    data: {
      companyId: rivalCo.id,
      productId: product.id,
      price: 25,
      currency: "EUR",
      unit: "pcs",
      sellCountries: ["DE"],
      sellChannels: ["ONLINE"],
    },
  });

  // Две точки и две полки в разных странах: касса продаёт по условиям страны полки.
  const atPoint = await prisma.companyPoint.create({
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
  const dePoint = await prisma.companyPoint.create({
    data: {
      companyId: co.id,
      name: `${TAG} точка Мюнхен`,
      type: "SHOP",
      status: "APPROVED",
      lat: 48.1351,
      lon: 11.582,
      city: "München",
      countryCode: "DE",
      timezone: "Europe/Berlin",
    },
  });
  const atShelf = await prisma.warehouse.create({
    data: { companyId: co.id, kind: "SHELF", name: `${TAG} полка Вена`, pointId: atPoint.id, countryCode: "AT" },
  });
  const deShelf = await prisma.warehouse.create({
    data: { companyId: co.id, kind: "SHELF", name: `${TAG} полка Мюнхен`, pointId: dePoint.id, countryCode: "DE" },
  });
  for (const shelf of [atShelf, deShelf]) {
    await prisma.stockBalance.create({ data: { warehouseId: shelf.id, productId: product.id, qty: 10 } });
    await prisma.stockMovement.create({
      data: {
        companyId: co.id,
        productId: product.id,
        kind: "RECEIPT",
        status: "DONE",
        qty: 10,
        toWarehouseId: shelf.id,
        note: "посев живого прогона EI",
      },
    });
  }

  console.log(
    JSON.stringify(
      {
        companyId: co.id,
        rivalCompanyId: rivalCo.id,
        productId: product.id,
        slug: product.slug,
        atShelfId: atShelf.id,
        deShelfId: deShelf.id,
        seller: { username: seller.username, token: await session(seller.id) },
        buyer: { username: buyer.username, token: await session(buyer.id) },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
