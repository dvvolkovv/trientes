/**
 * Посев живого прогона слайса HI (себестоимость партии и маржа по продаже).
 *
 * Что заводится: продавец-плательщик НДС с точкой и полкой; товар с **включённым** учётом
 * партий и ставкой налога 20 % (маржа считается от базы без налога — решение 3 спеки);
 * второй товар **без** партий — на нём видно честное «себестоимость не названа»; бухгалтер
 * с правом на отчёты, кладовщик только со складом; поставщик с отправленным заказом, у
 * строки которого названа цена — её приёмка и подставит в себестоимость партии; ключ API.
 *
 * Остатки посев **не наполняет**: приходы делает сам прогон через единственную дверь
 * записи — иначе сверка `stock-audit` считает товар «появившимся из воздуха» (дефект,
 * который поймал живой прогон CK).
 *
 * Уборка — `scripts/hi-live-clean.ts`. Живые записи не трогаем: прогон идёт на своём.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes, createHash } from "node:crypto";

const TAG = "hilive";

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5) },
  });
  return token;
}

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "HI владелец", preferredLocale: "ru", role: "USER" },
  });
  const book = await prisma.user.create({
    data: { username: `${TAG}_book`, name: "HI бухгалтер", preferredLocale: "ru", role: "USER" },
  });
  const keeper = await prisma.user.create({
    data: { username: `${TAG}_keeper`, name: "HI кладовщик", preferredLocale: "ru", role: "USER" },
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
      // Плательщик НДС: маржа обязана считаться от базы без налога, а не от итога чека.
      taxRegime: "VAT",
      taxNumber: "ATU00000000",
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });

  const bookRole = await prisma.companyTeamRole.create({
    data: {
      companyId: co.id,
      name: `${TAG} бухгалтер`,
      permissions: { reports: "EDIT", sales: "VIEW", products: "VIEW", warehouses: "VIEW" } as never,
    },
  });
  await prisma.companyMember.create({
    data: { companyId: co.id, userId: book.id, role: "VIEWER", roleId: bookRole.id },
  });

  // Кладовщик ведёт склад и кассу, но отчётов не видит: на нём проверяется, что маржа
  // охраняется деньгами, а себестоимость партии — складом (решение 7 спеки).
  const keeperRole = await prisma.companyTeamRole.create({
    data: {
      companyId: co.id,
      name: `${TAG} кладовщик`,
      permissions: { warehouses: "EDIT", products: "VIEW", sales: "EDIT", supply: "EDIT" } as never,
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
          "Паспорт набран ради живого прогона себестоимости и маржи и будет убран вместе с записью продавца.",
        photos: [{ url: `/uploads/products/${co.id}/${slug.replace(/-/g, "")}.jpg` }] as never,
        createdByCompanyId: co.id,
        ownerCompanyId: co.id,
        publishedAt: new Date(),
        publishedById: owner.id,
        publishConsentVersion: "wpp-1",
      },
    });

  const tea = await mk(`${TAG}-tea`, `${TAG} чай`);
  const lamp = await mk(`${TAG}-lamp`, `${TAG} лампа`);

  await prisma.productOffer.create({
    data: {
      companyId: co.id,
      productId: tea.id,
      price: 10,
      currency: "EUR",
      unit: "pcs",
      taxPercent: 20,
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
      taxPercent: 20,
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

  // Поставщик без портала: оба конца сделки держит покупатель, и приёмка доступна сразу.
  const supplier = await prisma.supplier.create({
    data: { companyId: co.id, name: `${TAG} поставщик`, contactName: "HI", email: "hi@example.org" },
  });
  const order = await prisma.supplyOrder.create({
    data: {
      companyId: co.id,
      supplierId: supplier.id,
      warehouseId: shelf.id,
      status: "SHIPPED",
      currency: "EUR",
      sentAt: new Date(),
      shippedAt: new Date(),
      lines: { create: [{ productId: tea.id, qty: 20, unit: "pcs", price: 6.5 }] },
    },
    select: { id: true, lines: { select: { id: true, price: true } } },
  });

  const apiKey = `tri_${randomBytes(24).toString("hex")}`;
  await prisma.merchantApiKey.create({
    data: {
      companyId: co.id,
      name: `${TAG} ключ`,
      prefix: apiKey.slice(0, 8),
      keyHash: createHash("sha256").update(apiKey).digest("hex"),
      scopes: ["stock:write", "sales:read"],
      createdById: owner.id,
    },
  });

  console.log(
    JSON.stringify(
      {
        companyId: co.id,
        teaId: tea.id,
        teaSlug: tea.slug,
        lampId: lamp.id,
        shelfId: shelf.id,
        orderId: order.id,
        orderLineId: order.lines[0].id,
        orderLinePrice: Number(order.lines[0].price),
        apiKey,
        ownerSession: await session(owner.id),
        bookSession: await session(book.id),
        keeperSession: await session(keeper.id),
        warehouseUrl: `/ru/cabinet/companies/${co.id}/warehouses/${shelf.id}`,
        tillUrl: `/ru/cabinet/companies/${co.id}/sales`,
        reportsUrl: `/ru/cabinet/companies/${co.id}/reports`,
        supplyUrl: `/ru/cabinet/companies/${co.id}/supply/${order.id}`,
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
