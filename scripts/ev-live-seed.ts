/**
 * Посев живого прогона слайса EV (заявка на закупку, ТЗ WPP 15.5): владелец, товаровед
 * с правом `supply: EDIT`, кладовщик без него, предприятие с двумя точками и двумя
 * полками, три паспорта в двух категориях, правила автозаказа со сроком поставки и
 * кратностью упаковки, история чеков для темпа и тренда, акция на одном предложении.
 *
 * Уборка — `scripts/ev-live-clean.ts`. Живые записи не трогаем: прогон идёт на своём.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

const TAG = "evlive";
const DAY = 86_400_000;

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5) },
  });
  return token;
}

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "EV владелец", preferredLocale: "ru", role: "USER" },
  });
  const buyerUser = await prisma.user.create({
    data: { username: `${TAG}_buyer`, name: "EV товаровед", preferredLocale: "ru", role: "USER" },
  });
  const keeper = await prisma.user.create({
    data: { username: `${TAG}_keeper`, name: "EV кладовщик", preferredLocale: "ru", role: "USER" },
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

  // Товаровед ведёт поставки и видит товары; кладовщик — только склады, и на нём видно,
  // что назначить ответственным того, кто раздела не видит, нельзя.
  const buyerRole = await prisma.companyTeamRole.create({
    data: {
      companyId: co.id,
      name: `${TAG} товаровед`,
      permissions: { supply: "EDIT", products: "VIEW", warehouses: "VIEW" } as never,
    },
  });
  const keeperRole = await prisma.companyTeamRole.create({
    data: {
      companyId: co.id,
      name: `${TAG} кладовщик`,
      permissions: { warehouses: "EDIT", products: "VIEW" } as never,
    },
  });
  await prisma.companyMember.create({
    data: { companyId: co.id, userId: buyerUser.id, role: "VIEWER", roleId: buyerRole.id },
  });
  await prisma.companyMember.create({
    data: { companyId: co.id, userId: keeper.id, role: "VIEWER", roleId: keeperRole.id },
  });

  const mk = async (slug: string, name: string, category: string) =>
    prisma.product.create({
      data: {
        slug: `${TAG}-${slug}`,
        name: `${TAG} ${name}`,
        kind: "GOODS",
        category,
        language: "ru",
        description:
          "Паспорт набран ради живого прогона заявки на закупку и будет убран вместе с записью предприятия.",
        photos: [{ url: `/uploads/products/${co.id}/${slug}.jpg` }] as never,
        createdByCompanyId: co.id,
        ownerCompanyId: co.id,
        publishedAt: new Date(),
        publishedById: owner.id,
        publishConsentVersion: "wpp-1",
      },
    });

  // Три паспорта: чай и кофе в «еде», лампа в «доме» — ось категории видна на них.
  const tea = await mk("tea", "чай", "food");
  const coffee = await mk("coffee", "кофе", "food");
  const lamp = await mk("lamp", "лампа", "home");

  for (const p of [tea, coffee, lamp]) {
    await prisma.productOffer.create({
      data: {
        companyId: co.id,
        productId: p.id,
        price: 10,
        currency: "EUR",
        unit: "pcs",
        sellCountries: ["AT"],
        sellChannels: ["OFFLINE"],
      },
    });
  }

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

  const supplier = await prisma.supplier.create({
    data: { companyId: co.id, name: `${TAG} поставщик`, email: "evlive@example.org" },
  });

  // Остатки: чай ниже порога, кофе выше порога (его поднимет срок поставки), лампа
  // выше порога и без продаж — она в черновик не попадёт вовсе.
  const stock: Record<string, number> = { [tea.id]: 4, [coffee.id]: 30, [lamp.id]: 40 };
  for (const [pid, qty] of Object.entries(stock)) {
    await prisma.stockBalance.create({ data: { warehouseId: shelf.id, productId: pid, qty } });
    await prisma.stockMovement.create({
      data: {
        companyId: co.id,
        productId: pid,
        kind: "RECEIPT",
        status: "DONE",
        qty,
        toWarehouseId: shelf.id,
        note: "посев живого прогона EV",
      },
    });
  }

  // Правила: у чая кратность 12 без срока, у кофе срок 14 дней без кратности, у лампы
  // обычное правило — на трёх видно и порог, и срок, и округление.
  const rules = [
    { productId: tea.id, minQty: 10, targetQty: 50, leadTimeDays: null, packSize: 12 },
    { productId: coffee.id, minQty: 10, targetQty: 50, leadTimeDays: 14, packSize: null },
    { productId: lamp.id, minQty: 10, targetQty: 50, leadTimeDays: null, packSize: null },
  ];
  for (const r of rules) {
    await prisma.reorderRule.create({
      data: {
        companyId: co.id,
        warehouseId: shelf.id,
        productId: r.productId,
        supplierId: supplier.id,
        minQty: r.minQty,
        targetQty: r.targetQty,
        leadTimeDays: r.leadTimeDays,
        packSize: r.packSize === null ? null : r.packSize,
      },
    });
  }

  // Чеки: у кофе ровный темп 2 в сутки за оба месяца (срок поставки сработает), у чая
  // продажи выросли вдвое к прошлому месяцу (тренд даст поправку).
  let number = 0;
  const sale = async (productId: string, qty: number, daysAgo: number) => {
    number += 1;
    const at = new Date(Date.now() - daysAgo * DAY);
    await prisma.sale.create({
      data: {
        companyId: co.id,
        number,
        warehouseId: shelf.id,
        pointId: point.id,
        currency: "EUR",
        listTotal: qty * 10,
        total: qty * 10,
        cashbackTotal: 0,
        payment: "CASH",
        status: "COMPLETED",
        createdAt: at,
        lines: {
          create: [
            {
              productId,
              name: "посев EV",
              unit: "pcs",
              qty,
              listPrice: 10,
              price: 10,
              cashbackAmount: 0,
            },
          ],
        },
      },
    });
  };
  // Кофе: 60 за месяц и 60 за предыдущий — тренда нет, темп 2 в сутки.
  await sale(coffee.id, 60, 10);
  await sale(coffee.id, 60, 40);
  // Чай: 40 за месяц против 10 за предыдущий — рост вчетверо, поправка обрежется вилкой.
  await sale(tea.id, 40, 5);
  await sale(tea.id, 10, 45);

  // Акция на кофе: она сильнее тренда и даст поправку «на срок акции».
  const coffeeOffer = await prisma.productOffer.findFirstOrThrow({
    where: { companyId: co.id, productId: coffee.id },
    select: { id: true },
  });
  const promo = await prisma.offerPromo.create({
    data: {
      offerId: coffeeOffer.id,
      companyId: co.id,
      productId: coffee.id,
      discountPercent: 15,
      endsAt: new Date(Date.now() + 10 * DAY),
      createdById: owner.id,
    },
  });

  console.log(
    JSON.stringify(
      {
        companyId: co.id,
        supplierId: supplier.id,
        shelfId: shelf.id,
        shelf2Id: shelf2.id,
        pointId: point.id,
        point2Id: point2.id,
        teaId: tea.id,
        coffeeId: coffee.id,
        lampId: lamp.id,
        promoId: promo.id,
        owner: { username: owner.username, userId: owner.id, token: await session(owner.id) },
        buyer: { username: buyerUser.username, userId: buyerUser.id, token: await session(buyerUser.id) },
        keeper: { username: keeper.username, userId: keeper.id, token: await session(keeper.id) },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
