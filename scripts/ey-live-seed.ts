/**
 * Посев живого прогона слайса EY (партии, серии, срок годности; ТЗ WPP раздел 7).
 *
 * Что заводится: продавец с точкой, полкой и оптовым складом; товар с **включённым**
 * учётом партий и тремя партиями — живая (срок через 40 дней), истекающая (через 3 дня) и
 * просроченная (срок вчера); второй товар **без** учёта партий — на нём видно, что
 * прежнее поведение не изменилось; ключ API, чтобы проверить ту же запись снаружи.
 *
 * Остатки наполняются приходами, а не строками баланса: иначе сверка `stock-audit` считает
 * товар «появившимся из воздуха» (дефект, который поймал живой прогон CK).
 *
 * Уборка — `scripts/ey-live-clean.ts`. Живые записи не трогаем: прогон идёт на своём.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes, createHash } from "node:crypto";
import { expirySnapshot } from "../src/lib/warehouse/lots";

const TAG = "eylive";
const day = 86_400_000;

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5) },
  });
  return token;
}

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "EY владелец", preferredLocale: "ru", role: "USER" },
  });
  const keeper = await prisma.user.create({
    data: { username: `${TAG}_keeper`, name: "EY кладовщик", preferredLocale: "ru", role: "USER" },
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
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });

  // Кладовщик ведёт склады и кассу, но цены не ставит: на нём видно, что выключатель
  // партий правит право `pricing`, а движение с партией — `warehouses`.
  const keeperRole = await prisma.companyTeamRole.create({
    data: {
      companyId: co.id,
      name: `${TAG} кладовщик`,
      permissions: { warehouses: "EDIT", products: "VIEW", sales: "EDIT" } as never,
    },
  });
  await prisma.companyMember.create({
    data: { companyId: co.id, userId: keeper.id, role: "VIEWER", roleId: keeperRole.id },
  });

  const mk = (slug: string, name: string) =>
    prisma.product.create({
      data: {
        slug,
        name,
        kind: "GOODS",
        category: "food",
        language: "ru",
        description:
          "Паспорт набран ради живого прогона партий и срока годности и будет убран вместе с записью продавца.",
        photos: [{ url: `/uploads/products/${co.id}/${slug.replace(/-/g, "")}.jpg` }] as never,
        createdByCompanyId: co.id,
        ownerCompanyId: co.id,
        publishedAt: new Date(),
        publishedById: owner.id,
        publishConsentVersion: "wpp-1",
      },
    });

  const milk = await mk(`${TAG}-milk`, `${TAG} молоко`);
  const lamp = await mk(`${TAG}-lamp`, `${TAG} лампа`);

  // У молока учёт партий включён, у лампы нет: второй товар — проверка того, что прежнее
  // поведение не изменилось ни на одном экране.
  await prisma.productOffer.create({
    data: {
      companyId: co.id,
      productId: milk.id,
      price: 1.9,
      currency: "EUR",
      unit: "pcs",
      cashbackPercent: 3,
      sellCountries: ["AT"],
      sellChannels: ["OFFLINE"],
      lotTracking: true,
      stockVisibility: "EXACT",
    },
  });
  await prisma.productOffer.create({
    data: {
      companyId: co.id,
      productId: lamp.id,
      price: 12,
      currency: "EUR",
      unit: "pcs",
      sellCountries: ["AT"],
      sellChannels: ["OFFLINE"],
      stockVisibility: "EXACT",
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
  const shelf = await prisma.warehouse.create({
    data: { companyId: co.id, kind: "SHELF", name: `${TAG} полка Вена`, pointId: point.id, countryCode: "AT" },
  });
  const depot = await prisma.warehouse.create({
    data: { companyId: co.id, kind: "WHOLESALE", name: `${TAG} склад`, countryCode: "AT" },
  });

  const lots = [
    { code: "L-FAR", expiresAt: new Date(Date.now() + 40 * day), qty: 6 },
    { code: "L-SOON", expiresAt: new Date(Date.now() + 3 * day), qty: 4 },
    { code: "L-DEAD", expiresAt: new Date(Date.now() - day), qty: 5 },
  ];
  const made: { code: string; id: string }[] = [];
  for (const l of lots) {
    const lot = await prisma.productLot.create({
      data: { companyId: co.id, productId: milk.id, code: l.code, expiresAt: l.expiresAt, createdById: owner.id },
    });
    made.push({ code: l.code, id: lot.id });
    await prisma.stockBalance.create({
      data: {
        warehouseId: shelf.id,
        productId: milk.id,
        lotId: lot.id,
        lotKey: lot.id,
        expiresAt: expirySnapshot(l.expiresAt),
        qty: l.qty,
      },
    });
    await prisma.stockMovement.create({
      data: {
        companyId: co.id,
        productId: milk.id,
        kind: "RECEIPT",
        status: "DONE",
        qty: l.qty,
        toWarehouseId: shelf.id,
        lotId: lot.id,
        note: "посев живого прогона EY",
      },
    });
  }

  // Лампа без партий: остаток лежит одной строкой, как было до слайса.
  await prisma.stockBalance.create({ data: { warehouseId: shelf.id, productId: lamp.id, qty: 7 } });
  await prisma.stockMovement.create({
    data: {
      companyId: co.id,
      productId: lamp.id,
      kind: "RECEIPT",
      status: "DONE",
      qty: 7,
      toWarehouseId: shelf.id,
      note: "посев живого прогона EY",
    },
  });

  const apiKey = `tri_${randomBytes(24).toString("hex")}`;
  await prisma.merchantApiKey.create({
    data: {
      companyId: co.id,
      name: `${TAG} ключ`,
      prefix: apiKey.slice(0, 8),
      keyHash: createHash("sha256").update(apiKey).digest("hex"),
      scopes: ["stock:write", "offers:write"],
      createdById: owner.id,
    },
  });

  console.log(
    JSON.stringify(
      {
        companyId: co.id,
        milkId: milk.id,
        milkSlug: milk.slug,
        lampId: lamp.id,
        lampSlug: lamp.slug,
        shelfId: shelf.id,
        depotId: depot.id,
        lots: made,
        apiKey,
        ownerSession: await session(owner.id),
        keeperSession: await session(keeper.id),
        warehouseUrl: `/ru/cabinet/companies/${co.id}/warehouses/${shelf.id}`,
        tillUrl: `/ru/cabinet/companies/${co.id}/sales`,
        offerUrl: `/ru/cabinet/companies/${co.id}/products/${milk.id}`,
        productUrl: `/ru/product/${milk.slug}`,
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
