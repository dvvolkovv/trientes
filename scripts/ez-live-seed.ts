/**
 * Посев живого прогона слайса EZ (адресный отзыв партии; ТЗ WPP 12.3).
 *
 * Что заводится:
 *  - **производитель** с предприятием и опубликованным паспортом, у которого включён учёт
 *    партий; две его партии (`L-GOOD`, `L-BAD`) на своём складе — из них он и выберет
 *    отзываемую нажатием;
 *  - **продавец, который ведёт партии**: полка с остатками по тем же кодам (5 и 7). На нём
 *    проверяется адресность: его предложение обязано остаться живым;
 *  - **продавец, который партий не ведёт**: остаток одной строкой 10. На нём проверяется
 *    «не знаю — гашу целиком»;
 *  - три покупателя с привязанными чеками: по `L-BAD`, по `L-GOOD` и **без партии**. По
 *    ним видно, что письмо адресное и разными словами.
 *
 * Остатки наполняются приходами (правило CK): иначе сверка `stock-audit` считает товар
 * «появившимся из воздуха». Уборка — `scripts/ez-live-clean.ts`.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";
import { expirySnapshot } from "../src/lib/warehouse/lots";

const TAG = "ezlive";
const day = 86_400_000;

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5) },
  });
  return token;
}

async function company(ownerId: string, suffix: string, display: string) {
  return prisma.company.create({
    data: {
      ownerUserId: ownerId,
      legalName: `${TAG} ${suffix} GmbH`,
      displayName: display,
      country: "AT",
      countryCode: "AT",
      city: "Wien",
      status: "APPROVED",
      timezone: "Europe/Vienna",
      members: { create: { userId: ownerId, role: "OWNER" } },
    },
    select: { id: true, displayName: true },
  });
}

async function shelf(companyId: string, name: string) {
  const point = await prisma.companyPoint.create({
    data: {
      companyId,
      name: `${name} точка`,
      type: "SHOP",
      status: "APPROVED",
      lat: 48.2082,
      lon: 16.3738,
      city: "Wien",
      countryCode: "AT",
      timezone: "Europe/Vienna",
    },
    select: { id: true },
  });
  return prisma.warehouse.create({
    data: { companyId, kind: "SHELF", name, pointId: point.id, countryCode: "AT" },
    select: { id: true },
  });
}

async function receipt(companyId: string, productId: string, warehouseId: string, lotId: string | null, qty: number, expiresAt: Date | null) {
  await prisma.stockBalance.create({
    data: {
      warehouseId,
      productId,
      lotId,
      lotKey: lotId ?? "",
      expiresAt: expirySnapshot(expiresAt),
      qty,
    },
  });
  await prisma.stockMovement.create({
    data: {
      companyId,
      productId,
      kind: "RECEIPT",
      status: "DONE",
      qty,
      toWarehouseId: warehouseId,
      lotId,
      note: "посев живого прогона EZ",
    },
  });
}

async function main() {
  const maker = await prisma.user.create({
    data: { username: `${TAG}_maker`, name: "EZ производитель", preferredLocale: "ru", role: "USER" },
  });
  const seller = await prisma.user.create({
    data: { username: `${TAG}_seller`, name: "EZ продавец с партиями", preferredLocale: "ru", role: "USER" },
  });
  const blind = await prisma.user.create({
    data: { username: `${TAG}_blind`, name: "EZ продавец без партий", preferredLocale: "ru", role: "USER" },
  });
  const buyerBad = await prisma.user.create({
    data: { username: `${TAG}_buyer_bad`, name: "EZ покупатель отозванной", preferredLocale: "ru", role: "USER" },
  });
  const buyerGood = await prisma.user.create({
    data: { username: `${TAG}_buyer_good`, name: "EZ покупатель другой партии", preferredLocale: "ru", role: "USER" },
  });
  const buyerBlind = await prisma.user.create({
    data: { username: `${TAG}_buyer_blind`, name: "EZ покупатель без партии", preferredLocale: "ru", role: "USER" },
  });

  const factory = await company(maker.id, "factory", `${TAG} фабрика`);
  const shop = await company(seller.id, "shop", `${TAG} лавка с партиями`);
  const kiosk = await company(blind.id, "kiosk", `${TAG} киоск без партий`);

  const product = await prisma.product.create({
    data: {
      slug: `${TAG}-syrup`,
      name: `${TAG} сироп`,
      kind: "GOODS",
      category: "food",
      language: "ru",
      description:
        "Паспорт набран ради живого прогона адресного отзыва партии и будет убран вместе с записями прогона.",
      photos: [{ url: `/uploads/products/${factory.id}/${TAG}syrup.jpg` }] as never,
      createdByCompanyId: factory.id,
      ownerCompanyId: factory.id,
      publishedAt: new Date(),
      publishedById: maker.id,
      publishConsentVersion: "wpp-1",
    },
    select: { id: true, slug: true },
  });

  // Производитель ведёт партии у себя: из этого списка он выберет отзываемую нажатием.
  const makerShelf = await shelf(factory.id, `${TAG} склад фабрики`);
  await prisma.productOffer.create({
    data: {
      companyId: factory.id,
      productId: product.id,
      price: 4,
      currency: "EUR",
      unit: "pcs",
      sellCountries: ["AT"],
      sellChannels: ["OFFLINE"],
      lotTracking: true,
      stockVisibility: "EXACT",
    },
  });

  const shopShelf = await shelf(shop.id, `${TAG} полка лавки`);
  await prisma.productOffer.create({
    data: {
      companyId: shop.id,
      productId: product.id,
      price: 6,
      currency: "EUR",
      unit: "pcs",
      cashbackPercent: 3,
      sellCountries: ["AT"],
      sellChannels: ["OFFLINE"],
      lotTracking: true,
      stockVisibility: "EXACT",
    },
  });

  const kioskShelf = await shelf(kiosk.id, `${TAG} полка киоска`);
  await prisma.productOffer.create({
    data: {
      companyId: kiosk.id,
      productId: product.id,
      price: 7,
      currency: "EUR",
      unit: "pcs",
      sellCountries: ["AT"],
      sellChannels: ["OFFLINE"],
      stockVisibility: "EXACT",
    },
  });

  const far = new Date(Date.now() + 120 * day);
  const near = new Date(Date.now() + 90 * day);
  const madeLots: { company: string; code: string; id: string }[] = [];
  for (const [companyId, warehouseId, label] of [
    [factory.id, makerShelf.id, "factory"],
    [shop.id, shopShelf.id, "shop"],
  ] as const) {
    for (const l of [
      { code: "L-GOOD", expiresAt: far, qty: label === "factory" ? 20 : 7 },
      { code: "L-BAD", expiresAt: near, qty: label === "factory" ? 30 : 5 },
    ]) {
      const lot = await prisma.productLot.create({
        data: {
          companyId,
          productId: product.id,
          code: l.code,
          expiresAt: l.expiresAt,
          createdById: companyId === factory.id ? maker.id : seller.id,
        },
        select: { id: true },
      });
      madeLots.push({ company: label, code: l.code, id: lot.id });
      await receipt(companyId, product.id, warehouseId, lot.id, l.qty, l.expiresAt);
    }
  }
  // Киоск партий не ведёт: остаток одной строкой, как до слайса EY.
  await receipt(kiosk.id, product.id, kioskShelf.id, null, 10, null);

  // Три чека: по отозванной партии, по другой партии и без партии вовсе.
  const badLotShop = madeLots.find((l) => l.company === "shop" && l.code === "L-BAD")!;
  const goodLotShop = madeLots.find((l) => l.company === "shop" && l.code === "L-GOOD")!;
  const sale = async (
    companyId: string,
    number: number,
    buyerId: string,
    createdById: string,
    lot: { id: string; code: string } | null,
  ) =>
    prisma.sale.create({
      data: {
        companyId,
        number,
        currency: "EUR",
        listTotal: 6,
        total: 6,
        cashbackTotal: 0,
        payment: "CASH",
        status: "COMPLETED",
        buyerUserId: buyerId,
        buyerClaimedAt: new Date(),
        createdById,
        lines: {
          create: [
            {
              productId: product.id,
              name: `${TAG} сироп`,
              unit: "pcs",
              qty: 1,
              listPrice: 6,
              price: 6,
              cashbackAmount: 0,
              lotId: lot?.id ?? null,
              lotCode: lot?.code ?? null,
              lotExpiresAt: lot ? near : null,
            },
          ],
        },
      },
      select: { id: true },
    });
  await sale(shop.id, 1, buyerBad.id, seller.id, badLotShop);
  await sale(shop.id, 2, buyerGood.id, seller.id, goodLotShop);
  await sale(kiosk.id, 1, buyerBlind.id, blind.id, null);

  console.log(
    JSON.stringify(
      {
        productId: product.id,
        productSlug: product.slug,
        factoryId: factory.id,
        shopId: shop.id,
        kioskId: kiosk.id,
        shelves: { factory: makerShelf.id, shop: shopShelf.id, kiosk: kioskShelf.id },
        lots: madeLots,
        buyers: { bad: buyerBad.id, good: buyerGood.id, blind: buyerBlind.id },
        sessions: {
          maker: await session(maker.id),
          seller: await session(seller.id),
          blind: await session(blind.id),
        },
        urls: {
          makerCabinet: `/ru/cabinet/companies/${factory.id}/products/${product.id}`,
          sellerCabinet: `/ru/cabinet/companies/${shop.id}/products/${product.id}`,
          sellerWarehouse: `/ru/cabinet/companies/${shop.id}/warehouses/${shopShelf.id}`,
          sellerTill: `/ru/cabinet/companies/${shop.id}/sales`,
          product: `/ru/product/${product.slug}`,
        },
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
