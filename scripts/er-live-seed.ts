/**
 * Посев живого прогона слайса ER (режимы цены, ТЗ WPP 19.1): предприятие-продавец с
 * тремя паспортами — ступени по объёму, договорная цена, цена по запросу, — покупатель,
 * сотрудник без права на цену и полка с товаром для кассы.
 *
 * Уборка — `scripts/er-live-clean.ts`. Живые записи не трогаем: прогон идёт на своём.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

const TAG = "erlive";

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5) },
  });
  return token;
}

async function main() {
  const seller = await prisma.user.create({
    data: { username: `${TAG}_seller`, name: "ER продавец", preferredLocale: "ru", role: "USER" },
  });
  const buyer = await prisma.user.create({
    data: { username: `${TAG}_buyer`, name: "ER покупатель", preferredLocale: "ru", role: "USER" },
  });
  const clerk = await prisma.user.create({
    data: { username: `${TAG}_clerk`, name: "ER кладовщик", preferredLocale: "ru", role: "USER" },
  });

  const company = await prisma.company.create({
    data: {
      ownerUserId: seller.id,
      legalName: `${TAG} shop s.r.o.`,
      displayName: `${TAG} лавка`,
      country: "CZ",
      countryCode: "CZ",
      city: "Praha",
      status: "APPROVED",
      timezone: "Europe/Prague",
      taxRegime: "VAT",
      members: { create: { userId: seller.id, role: "OWNER" } },
    },
  });

  // Кладовщик: право на склад и товары, но не на цену — он не должен ни видеть режим в
  // форме, ни отвечать на заявки о цене.
  const role = await prisma.companyTeamRole.create({
    data: {
      companyId: company.id,
      name: "Кладовщик",
      permissions: { warehouses: "EDIT", products: "VIEW", sales: "EDIT" } as never,
    },
  });
  await prisma.companyMember.create({
    data: { companyId: company.id, userId: clerk.id, role: "VIEWER", roleId: role.id },
  });

  const point = await prisma.companyPoint.create({
    data: {
      companyId: company.id,
      name: `${TAG} лавка`,
      type: "SHOP",
      status: "APPROVED",
      lat: 50.087,
      lon: 14.421,
      city: "Praha",
      countryCode: "CZ",
      address: "Praha, Staré Město",
      timezone: "Europe/Prague",
    },
  });
  const shelf = await prisma.warehouse.create({
    data: { companyId: company.id, name: `${TAG} полка`, kind: "SHELF", pointId: point.id },
  });

  async function passport(suffix: string, name: string) {
    return prisma.product.create({
      data: {
        slug: `${TAG}-${suffix}`,
        name: `${TAG} ${name}`,
        kind: "GOODS",
        category: "food",
        language: "ru",
        description:
          "Товар набран ради живого прогона режимов цены и будет убран вместе с записью продавца.",
        photos: [{ url: `/uploads/products/${company.id}/${TAG}.jpg` }] as never,
        createdByCompanyId: company.id,
        ownerCompanyId: company.id,
        publishedAt: new Date(),
        publishedById: seller.id,
        publishConsentVersion: "wpp-1",
        sellerAccess: "OPEN",
      },
    });
  }

  const tiered = await passport("tea", "чай оптом");
  const negotiable = await passport("beans", "кофе договорной");
  const onRequest = await passport("project", "кофемашина под заказ");

  // Ступени по объёму: цена 10, от 10 шт — 9, от 100 шт — минус 20 %.
  const tieredOffer = await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: tiered.id,
      price: "10",
      currency: "EUR",
      unit: "pcs",
      taxPercent: "21",
      priceMode: "TIERED",
      status: "ACTIVE",
      priceTiers: {
        create: [
          { minQty: "10", price: "9" },
          { minQty: "100", discountPercent: "20" },
        ],
      },
    },
  });
  await prisma.stockBalance.create({
    data: { warehouseId: shelf.id, productId: tiered.id, qty: "500" },
  });
  await prisma.stockMovement.create({
    data: {
      companyId: company.id,
      productId: tiered.id,
      kind: "RECEIPT",
      status: "DONE",
      qty: "500",
      toWarehouseId: shelf.id,
      createdById: seller.id,
    },
  });

  // Договорная цена: минимум 7, срок ответа сутки. Базовая цена 12 — покупателю её не
  // показываем.
  const negotiableOffer = await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: negotiable.id,
      price: "12",
      currency: "EUR",
      unit: "pcs",
      priceMode: "NEGOTIABLE",
      negotiateMinPrice: "7",
      negotiateReplyHours: 24,
      status: "ACTIVE",
    },
  });

  // Цена по запросу: расчёт присылает продавец, покупатель цену не называет.
  const onRequestOffer = await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: onRequest.id,
      price: "1500",
      currency: "EUR",
      unit: "pcs",
      priceMode: "ON_REQUEST",
      status: "ACTIVE",
    },
  });

  console.log(
    JSON.stringify(
      {
        seller: { id: seller.id, session: await session(seller.id), companyId: company.id },
        buyer: { id: buyer.id, session: await session(buyer.id) },
        clerk: { id: clerk.id, session: await session(clerk.id) },
        tiered: { slug: tiered.slug, productId: tiered.id, offerId: tieredOffer.id },
        negotiable: { slug: negotiable.slug, productId: negotiable.id, offerId: negotiableOffer.id },
        onRequest: { slug: onRequest.slug, productId: onRequest.id, offerId: onRequestOffer.id },
        shelf: { id: shelf.id },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
