/**
 * Посев живого прогона слайса HJ (журнал проводок и первичные документы).
 *
 * Что заводится: продавец-плательщик НДС в Австрии с точкой и полкой; товар с учётом
 * партий (на нём видна себестоимость продаж) и товар без партий (на нём — честное
 * «закупочная цена не названа»); бухгалтер с правом правки отчётов и кладовщик только
 * со складом — на нём проверяется, что выгрузка охраняется правом, а раздел скрыт.
 * Валюта учёта **не названа нарочно**: прогон обязан показать, что итогов нет, а
 * документы видны, и что валюту называет человек.
 *
 * Остатки и чеки посев не наполняет: их делает сам прогон единственными дверьми записи —
 * иначе сверка `stock-audit` считает товар «появившимся из воздуха» (дефект CK).
 *
 * Уборка — `scripts/hj-live-clean.ts`.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

const TAG = "hjlive";

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5) },
  });
  return token;
}

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "HJ владелец", preferredLocale: "ru", role: "USER" },
  });
  const book = await prisma.user.create({
    data: { username: `${TAG}_book`, name: "HJ бухгалтер", preferredLocale: "ru", role: "USER" },
  });
  const keeper = await prisma.user.create({
    data: { username: `${TAG}_keeper`, name: "HJ кладовщик", preferredLocale: "ru", role: "USER" },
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
      activities: ["goods"],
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
          "Паспорт набран ради живого прогона журнала проводок и будет убран вместе с записью продавца.",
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
  const store = await prisma.warehouse.create({
    data: { companyId: co.id, kind: "WHOLESALE", name: `${TAG} склад`, countryCode: "AT" },
  });

  // Крипто-операции: одна с названной фиатной стороной, вторая — без неё (перевод между
  // своими кошельками). Вторая обязана остаться документом без проводки.
  await prisma.companyCryptoOperation.create({
    data: {
      companyId: co.id,
      kind: "CONVERSION",
      coin: "BTC",
      amount: 0.01,
      rate: 90000,
      currency: "EUR",
      fiatAmount: 900,
      happenedAt: new Date(),
      createdById: owner.id,
      note: `${TAG} обмен`,
    },
  });
  await prisma.companyCryptoOperation.create({
    data: {
      companyId: co.id,
      kind: "WITHDRAWAL",
      coin: "BTC",
      amount: 0.002,
      currency: "EUR",
      happenedAt: new Date(),
      createdById: owner.id,
      note: `${TAG} вывод без курса`,
    },
  });

  console.log(
    JSON.stringify(
      {
        companyId: co.id,
        teaId: tea.id,
        lampId: lamp.id,
        shelfId: shelf.id,
        storeId: store.id,
        ownerSession: await session(owner.id),
        bookSession: await session(book.id),
        keeperSession: await session(keeper.id),
        accountingUrl: `/ru/cabinet/companies/${co.id}/accounting`,
        warehouseUrl: `/ru/cabinet/companies/${co.id}/warehouses/${shelf.id}`,
        tillUrl: `/ru/cabinet/companies/${co.id}/sales`,
        exportUrl: `/api/company-accounting/${co.id}/export?range=month`,
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
