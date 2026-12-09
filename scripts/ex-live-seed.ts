/**
 * Посев живого прогона слайса EX (видимость остатка, ТЗ WPP раздел 7): продавец с двумя
 * точками и двумя полками, товар с разным остатком на полках (2 и 9 — чтобы «мало»,
 * «есть» и сумма были различимы), услуга (у неё наличия нет вовсе) и политика паспорта
 * с умолчанием видимости.
 *
 * Уборка — `scripts/ex-live-clean.ts`. Живые записи не трогаем: прогон идёт на своём.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

const TAG = "exlive";

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5) },
  });
  return token;
}

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "EX владелец", preferredLocale: "ru", role: "USER" },
  });
  const keeper = await prisma.user.create({
    data: { username: `${TAG}_keeper`, name: "EX кладовщик", preferredLocale: "ru", role: "USER" },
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

  // Кладовщик ведёт склады, но цену не ставит: на нём видно, что видимость остатка
  // правит право `pricing`, а не «работа со складом».
  const keeperRole = await prisma.companyTeamRole.create({
    data: {
      companyId: co.id,
      name: `${TAG} кладовщик`,
      permissions: { warehouses: "EDIT", products: "VIEW" } as never,
    },
  });
  await prisma.companyMember.create({
    data: { companyId: co.id, userId: keeper.id, role: "VIEWER", roleId: keeperRole.id },
  });

  const policy = await prisma.policyTemplate.create({
    data: {
      companyId: co.id,
      name: `${TAG} политика`,
      settings: { stockVisibility: "EXACT", stockLowQty: 3 } as never,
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
        "Чай листовой. Описание набрано ради живого прогона видимости остатка и будет убрано вместе с записью.",
      photos: [{ url: `/uploads/products/${co.id}/exlivetea.jpg` }] as never,
      createdByCompanyId: co.id,
      ownerCompanyId: co.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
  });

  // Услуга: у неё наличия нет по построению, и строки о нём быть не должно ни при одном
  // уровне видимости.
  const service = await prisma.product.create({
    data: {
      slug: `${TAG}-class`,
      name: `${TAG} занятие`,
      kind: "CLASS",
      category: "services",
      language: "ru",
      description:
        "Занятие по записи. Паспорт набран ради живого прогона видимости остатка и будет убран вместе с записью.",
      photos: [{ url: `/uploads/products/${co.id}/exliveclass.jpg` }] as never,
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
      price: 9.5,
      currency: "EUR",
      unit: "pcs",
      cashbackPercent: 3,
      sellCountries: ["AT"],
      sellChannels: ["OFFLINE"],
    },
  });
  await prisma.productOffer.create({
    data: {
      companyId: co.id,
      productId: service.id,
      price: 18,
      currency: "EUR",
      unit: "place",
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
  // Полка наполняется приходом, а не строкой баланса: иначе сверка остатков считает
  // товар «появившимся из воздуха» (дефект, который поймал живой прогон CK).
  for (const [w, qty] of [
    [shelf, 2],
    [shelf2, 9],
  ] as const) {
    await prisma.stockBalance.create({ data: { warehouseId: w.id, productId: product.id, qty } });
    await prisma.stockMovement.create({
      data: {
        companyId: co.id,
        productId: product.id,
        kind: "RECEIPT",
        status: "DONE",
        qty,
        toWarehouseId: w.id,
        note: "посев живого прогона EX",
      },
    });
  }

  console.log(
    JSON.stringify(
      {
        companyId: co.id,
        productId: product.id,
        slug: product.slug,
        serviceSlug: service.slug,
        shelfId: shelf.id,
        shelf2Id: shelf2.id,
        policyId: policy.id,
        ownerSession: await session(owner.id),
        keeperSession: await session(keeper.id),
        offerUrl: `/ru/cabinet/companies/${co.id}/products/${product.id}`,
        productUrl: `/ru/product/${product.slug}`,
        showcaseUrl: `/ru/companies/${co.id}/showcase`,
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
