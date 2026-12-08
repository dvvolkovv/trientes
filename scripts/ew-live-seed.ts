/**
 * Посев живого прогона слайса EW (паспорт как канал закупки, ТЗ WPP 15.5 п. 4):
 * производитель с опубликованным паспортом и оптовым прайсом, покупатель с
 * предложением к этому паспорту (основание покупать), посторонний продавец для
 * проверки 404, бесхозный паспорт для правила автозаказа без производителя.
 *
 * Уборка — `scripts/ew-live-clean.ts`. Живые записи не трогаем: прогон идёт на своём.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

const TAG = "ewlive";

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5) },
  });
  return token;
}

async function main() {
  const makerUser = await prisma.user.create({
    data: { username: `${TAG}_maker`, name: "EW производитель", preferredLocale: "ru", role: "USER" },
  });
  const buyerOwner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "EW владелец лавки", preferredLocale: "ru", role: "USER" },
  });
  const buyerStaff = await prisma.user.create({
    data: { username: `${TAG}_buyer`, name: "EW товаровед", preferredLocale: "ru", role: "USER" },
  });
  const keeper = await prisma.user.create({
    data: { username: `${TAG}_keeper`, name: "EW кладовщик", preferredLocale: "ru", role: "USER" },
  });
  const stranger = await prisma.user.create({
    data: { username: `${TAG}_stranger`, name: "EW посторонний", preferredLocale: "ru", role: "USER" },
  });

  const company = async (user: { id: string }, slug: string, name: string) =>
    prisma.company.create({
      data: {
        ownerUserId: user.id,
        legalName: `${TAG} ${slug} GmbH`,
        displayName: `${TAG} ${name}`,
        country: "AT",
        countryCode: "AT",
        city: "Wien",
        status: "APPROVED",
        timezone: "Europe/Vienna",
        members: { create: { userId: user.id, role: "OWNER" } },
      },
    });

  const maker = await company(makerUser, "maker", "фабрика");
  const shop = await company(buyerOwner, "shop", "лавка");
  const other = await company(stranger, "other", "чужая лавка");

  // Товаровед ведёт поставки, кладовщик их не видит вовсе — на нём проверяется 404.
  const buyerRole = await prisma.companyTeamRole.create({
    data: {
      companyId: shop.id,
      name: `${TAG} товаровед`,
      permissions: { supply: "EDIT", products: "VIEW", pricing: "VIEW", warehouses: "VIEW" } as never,
    },
  });
  const keeperRole = await prisma.companyTeamRole.create({
    data: {
      companyId: shop.id,
      name: `${TAG} кладовщик`,
      permissions: { warehouses: "EDIT", products: "VIEW" } as never,
    },
  });
  await prisma.companyMember.create({
    data: { companyId: shop.id, userId: buyerStaff.id, role: "VIEWER", roleId: buyerRole.id },
  });
  await prisma.companyMember.create({
    data: { companyId: shop.id, userId: keeper.id, role: "VIEWER", roleId: keeperRole.id },
  });

  const mk = async (slug: string, name: string, ownerCompanyId: string | null) =>
    prisma.product.create({
      data: {
        slug: `${TAG}-${slug}`,
        name: `${TAG} ${name}`,
        kind: "GOODS",
        category: "food",
        language: "ru",
        description:
          "Паспорт набран ради живого прогона канала закупки и будет убран вместе с записями предприятий.",
        photos: [{ url: `/uploads/products/${maker.id}/${slug}.jpg` }] as never,
        createdByCompanyId: maker.id,
        ownerCompanyId,
        publishedAt: new Date(),
        publishedById: makerUser.id,
        publishConsentVersion: "wpp-1",
      },
    });

  // Два паспорта фабрики: чай и кофе — заказ пойдёт на оба (в одном документе).
  const tea = await mk("tea", "чай", maker.id);
  const coffee = await mk("coffee", "кофе", maker.id);
  // Бесхозный паспорт: заводило третье предприятие, хозяина нет — правило автозаказа
  // «у производителя паспорта» по нему пропускается с причиной.
  const orphan = await prisma.product.create({
    data: {
      slug: `${TAG}-orphan`,
      name: `${TAG} сироп`,
      kind: "GOODS",
      category: "food",
      language: "ru",
      description: "Бесхозный паспорт живого прогона EW: хозяина нет, адресата заявки назвать нечем.",
      photos: [{ url: `/uploads/products/${other.id}/orphan.jpg` }] as never,
      createdByCompanyId: other.id,
      ownerCompanyId: null,
      publishedAt: new Date(),
      publishConsentVersion: "wpp-1",
    },
  });

  // Прайс производителя: база 6 EUR, от 100 шт. — 5,40 (так видно, что цена в строку
  // заказа подставляется из прайса, а не набирается руками).
  for (const row of [
    { minQty: 1, price: 6 },
    { minQty: 100, price: 5.4 },
  ]) {
    await prisma.wholesalePrice.create({
      data: {
        productId: tea.id,
        ownerCompanyId: maker.id,
        scope: "ALL",
        minQty: row.minQty,
        price: row.price,
        currency: "EUR",
        unit: "pcs",
      },
    });
  }
  await prisma.wholesalePrice.create({
    data: {
      productId: coffee.id,
      ownerCompanyId: maker.id,
      scope: "ALL",
      minQty: 1,
      price: 9,
      currency: "EUR",
      unit: "pcs",
    },
  });

  // Основание покупать у лавки — своё предложение к паспорту фабрики (правило EQ).
  for (const p of [tea, coffee]) {
    await prisma.productOffer.create({
      data: {
        companyId: shop.id,
        productId: p.id,
        price: 12,
        currency: "EUR",
        unit: "pcs",
        sellCountries: ["AT"],
        sellChannels: ["OFFLINE"],
      },
    });
  }

  const point = await prisma.companyPoint.create({
    data: {
      companyId: shop.id,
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
  const shelf = await prisma.warehouse.create({
    data: { companyId: shop.id, kind: "SHELF", name: `${TAG} полка Вена`, pointId: point.id, countryCode: "AT" },
  });
  await prisma.stockBalance.create({ data: { warehouseId: shelf.id, productId: tea.id, qty: 4 } });
  await prisma.stockMovement.create({
    data: {
      companyId: shop.id,
      productId: tea.id,
      kind: "RECEIPT",
      status: "DONE",
      qty: 4,
      toWarehouseId: shelf.id,
      note: "посев живого прогона EW",
    },
  });

  // Правила автозаказа: у чая адресат «производитель паспорта», у сиропа — тот же
  // адресат, но производителя нет вовсе (прогон обязан назвать причину пропуска).
  await prisma.reorderRule.create({
    data: {
      companyId: shop.id,
      warehouseId: shelf.id,
      productId: tea.id,
      supplierId: null,
      toProducer: true,
      minQty: 10,
      targetQty: 50,
    },
  });
  await prisma.reorderRule.create({
    data: {
      companyId: shop.id,
      warehouseId: shelf.id,
      productId: orphan.id,
      supplierId: null,
      toProducer: true,
      minQty: 10,
      targetQty: 50,
    },
  });

  console.log(
    JSON.stringify(
      {
        maker: { companyId: maker.id, session: await session(makerUser.id) },
        shop: { companyId: shop.id, ownerSession: await session(buyerOwner.id), buyerSession: await session(buyerStaff.id), keeperSession: await session(keeper.id) },
        other: { companyId: other.id, session: await session(stranger.id) },
        products: { tea: tea.id, coffee: coffee.id, orphan: orphan.id },
        warehouse: shelf.id,
        slugs: { tea: tea.slug, coffee: coffee.slug },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
