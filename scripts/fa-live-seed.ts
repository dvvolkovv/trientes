/**
 * Посев живого прогона слайса FA (метка на упаковке: проверка партии и этикетки; ТЗ WPP
 * 13А.1).
 *
 * Что заводится:
 *  - **производитель** с предприятием, опубликованным паспортом со штрихкодом и тремя
 *    своими партиями: живая `L-GOOD`, просроченная `L-OLD` и отзываемая `L-BAD`;
 *  - **второй продавец** с полкой и теми же кодами `L-GOOD`/`L-BAD`, но у `L-GOOD` **свой,
 *    другой срок** — на нём проверяется «продавцы указывают разные сроки»;
 *  - **кладовщик без права на паспорта** — на нём проверяется доступ к этикеткам;
 *  - второй паспорт **без штрихкода** — на нём проверяется прямая ссылка `?lot=` вместо
 *    GS1-линка.
 *
 * Остатки наполняются приходами (правило CK): иначе сверка `stock-audit` считает товар
 * «появившимся из воздуха». Уборка — `scripts/fa-live-clean.ts`.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { expirySnapshot } from "../src/lib/warehouse/lots";

const TAG = "falive";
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

async function receipt(
  companyId: string,
  productId: string,
  warehouseId: string,
  lotId: string | null,
  qty: number,
  expiresAt: Date | null,
) {
  await prisma.stockBalance.create({
    data: { warehouseId, productId, lotId, lotKey: lotId ?? "", expiresAt: expirySnapshot(expiresAt), qty },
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
      note: "посев живого прогона FA",
    },
  });
}

async function main() {
  const maker = await prisma.user.create({
    data: { username: `${TAG}_maker`, name: "FA производитель", preferredLocale: "ru", role: "USER" },
  });
  const seller = await prisma.user.create({
    data: { username: `${TAG}_seller`, name: "FA продавец", preferredLocale: "ru", role: "USER" },
  });
  const keeper = await prisma.user.create({
    data: { username: `${TAG}_keeper`, name: "FA кладовщик", preferredLocale: "ru", role: "USER" },
  });

  const factory = await company(maker.id, "factory", `${TAG} фабрика`);
  const shop = await company(seller.id, "shop", `${TAG} лавка`);

  // Кладовщик без права на паспорта: своя роль предприятия только со складами.
  const role = await prisma.companyTeamRole.create({
    data: {
      companyId: factory.id,
      name: "Кладовщик FA",
      permissions: { warehouses: "EDIT" } as never,
    },
    select: { id: true },
  });
  await prisma.companyMember.create({
    data: { companyId: factory.id, userId: keeper.id, role: "VIEWER", roleId: role.id },
  });

  const product = await prisma.product.create({
    data: {
      slug: `${TAG}-jam`,
      name: `${TAG} варенье`,
      kind: "GOODS",
      category: "food",
      language: "ru",
      gtin: "4006381333931",
      description:
        "Паспорт набран ради живого прогона метки на упаковке и будет убран вместе с записями прогона.",
      photos: [{ url: `/uploads/products/${factory.id}/${TAG}jam.jpg` }] as never,
      createdByCompanyId: factory.id,
      ownerCompanyId: factory.id,
      publishedAt: new Date(),
      publishedById: maker.id,
      publishConsentVersion: "wpp-1",
    },
    select: { id: true, slug: true, gtin: true },
  });

  const plain = await prisma.product.create({
    data: {
      slug: `${TAG}-honey`,
      name: `${TAG} мёд без штрихкода`,
      kind: "GOODS",
      category: "food",
      language: "ru",
      description:
        "Второй паспорт прогона FA: у него нет штрихкода, поэтому этикетка печатает прямую ссылку.",
      photos: [{ url: `/uploads/products/${factory.id}/${TAG}honey.jpg` }] as never,
      createdByCompanyId: factory.id,
      ownerCompanyId: factory.id,
      publishedAt: new Date(),
      publishedById: maker.id,
      publishConsentVersion: "wpp-1",
    },
    select: { id: true, slug: true },
  });

  const makerShelf = await shelf(factory.id, `${TAG} склад фабрики`);
  const shopShelf = await shelf(shop.id, `${TAG} полка лавки`);
  for (const [companyId, productId, price] of [
    [factory.id, product.id, 4],
    [shop.id, product.id, 6],
    [factory.id, plain.id, 5],
  ] as const) {
    await prisma.productOffer.create({
      data: {
        companyId,
        productId,
        price,
        currency: "EUR",
        unit: "pcs",
        sellCountries: ["AT"],
        sellChannels: ["OFFLINE"],
        lotTracking: true,
        stockVisibility: "EXACT",
      },
    });
  }

  const far = new Date(Date.now() + 200 * day);
  const near = new Date(Date.now() + 60 * day);
  const past = new Date(Date.now() - 10 * day);
  const made: { label: string; code: string; id: string }[] = [];
  const lot = async (
    companyId: string,
    productId: string,
    warehouseId: string,
    label: string,
    code: string,
    expiresAt: Date | null,
    qty: number,
    userId: string,
  ) => {
    const row = await prisma.productLot.create({
      data: { companyId, productId, code, expiresAt, createdById: userId },
      select: { id: true },
    });
    made.push({ label, code, id: row.id });
    await receipt(companyId, productId, warehouseId, row.id, qty, expiresAt);
  };

  await lot(factory.id, product.id, makerShelf.id, "factory", "L-GOOD", far, 20, maker.id);
  await lot(factory.id, product.id, makerShelf.id, "factory", "L-BAD", near, 30, maker.id);
  await lot(factory.id, product.id, makerShelf.id, "factory", "L-OLD", past, 4, maker.id);
  // У лавки тот же код `L-GOOD`, но **другой** срок: на этом проверяется расхождение.
  await lot(shop.id, product.id, shopShelf.id, "shop", "L-GOOD", near, 7, seller.id);
  await lot(shop.id, product.id, shopShelf.id, "shop", "L-BAD", near, 5, seller.id);
  // Партия у паспорта без штрихкода — на ней проверяется прямая ссылка `?lot=`.
  await lot(factory.id, plain.id, makerShelf.id, "factory", "H-1", far, 9, maker.id);

  console.log(
    JSON.stringify(
      {
        product: product.slug,
        gtin: product.gtin,
        plain: plain.slug,
        factory: factory.id,
        shop: shop.id,
        productId: product.id,
        plainId: plain.id,
        lots: made,
        sessions: {
          maker: await session(maker.id),
          seller: await session(seller.id),
          keeper: await session(keeper.id),
        },
      },
      null,
      1,
    ),
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
