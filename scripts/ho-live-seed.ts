/**
 * Посев живого прогона слайса HO (налоговый консультант и закрытие периода).
 * Убирается `scripts/ho-live-clean.ts`.
 *
 * Заводит предприятие с бухгалтерией, владельца, **внешнего налогового консультанта**
 * (член со своей ролью из шаблона `advisor`: только `tax` и `reports`), кассира (право
 * `sales`, налоговых настроек нет) — и факты прошлого месяца, которые закрытие обязано
 * запереть: чек с расходом с полки и крипто-операцию.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

async function user(username: string, name: string) {
  const u = await prisma.user.create({
    data: { username, email: `${username}@example.test`, name, preferredLocale: "ru", role: "USER" },
    select: { id: true, username: true },
  });
  const token = randomBytes(24).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId: u.id, expires: new Date(Date.now() + 7 * 86400_000), createdAt: new Date() },
  });
  return { ...u, token };
}

/** Первый день прошлого месяца по UTC: пояс предприятия в прогоне — Europe/Vienna. */
function lastMonthDay(day: number): Date {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, day, 10, 0, 0));
  return d;
}

async function main() {
  const owner = await user("holive_owner", "Ольга Владелец");
  const advisor = await user("holive_advisor", "Тарас Консультант");
  const cashier = await user("holive_cashier", "Кира Кассир");
  const buyer = await user("holive_buyer", "Анна Покупатель");

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: "HO live GmbH",
      displayName: "HO live лавка",
      status: "APPROVED",
      country: "AT",
      countryCode: "AT",
      city: "Wien",
      activities: ["goods"],
      taxRegime: "VAT",
      taxNumber: "ATU00000000",
      accountingCurrency: "EUR",
    },
    select: { id: true, displayName: true },
  });
  await prisma.companyMember.create({ data: { companyId: company.id, userId: owner.id, role: "OWNER" } });

  // Налоговый консультант: ровно шаблон `advisor` — вся бухгалтерия и налоговые
  // настройки, и ничего больше (ни кассы, ни витрины, ни цены).
  const advisorRole = await prisma.companyTeamRole.create({
    data: { companyId: company.id, name: "Налоговый консультант", permissions: { reports: "EDIT", tax: "EDIT" } },
    select: { id: true },
  });
  await prisma.companyMember.create({
    data: { companyId: company.id, userId: advisor.id, role: "VIEWER", roleId: advisorRole.id },
  });

  // Кассир: право кассы без налоговых настроек — он и упрётся в закрытый месяц.
  const cashierRole = await prisma.companyTeamRole.create({
    data: { companyId: company.id, name: "Кассир", permissions: { sales: "EDIT", products: "VIEW" } },
    select: { id: true },
  });
  await prisma.companyMember.create({
    data: { companyId: company.id, userId: cashier.id, role: "VIEWER", roleId: cashierRole.id },
  });

  const point = await prisma.companyPoint.create({
    data: {
      companyId: company.id,
      type: "SHOP",
      name: "HO live точка",
      status: "APPROVED",
      lat: 48.2106,
      lon: 16.3769,
      city: "Wien",
      countryCode: "AT",
      timezone: "Europe/Vienna",
    },
    select: { id: true },
  });
  const shelf = await prisma.warehouse.create({
    data: { companyId: company.id, kind: "SHELF", name: "HO live полка", pointId: point.id, countryCode: "AT" },
    select: { id: true },
  });

  const product = await prisma.product.create({
    data: {
      name: "HO live чай",
      slug: `holive-tea-${randomBytes(3).toString("hex")}`,
      category: "food",
      kind: "GOODS",
      description: "Чай живого прогона закрытия периода: описание для публикации паспорта.",
      language: "ru",
      createdByCompanyId: company.id,
      publishedAt: new Date(),
      publishConsentVersion: "wpp-1",
      photos: [{ url: "/uploads/products/placeholder.png" }],
    },
    select: { id: true },
  });
  await prisma.productOffer.create({
    data: { companyId: company.id, productId: product.id, price: 12, currency: "EUR", unit: "pcs", taxPercent: 20 },
  });
  await prisma.stockBalance.create({
    data: { warehouseId: shelf.id, productId: product.id, qty: 20, lotKey: "", expiresAt: new Date("2999-01-01") },
  });

  async function receipt(input: { number: number; at: Date }) {
    const sale = await prisma.sale.create({
      data: {
        companyId: company.id,
        number: input.number,
        warehouseId: shelf.id,
        pointId: point.id,
        currency: "EUR",
        listTotal: 12,
        total: 12,
        cashbackTotal: 0,
        taxTotal: 2,
        taxRegime: "VAT",
        taxNumber: "ATU00000000",
        payment: "CASH",
        status: "COMPLETED",
        buyerUserId: buyer.id,
        buyerClaimedAt: input.at,
        createdById: cashier.id,
        createdAt: input.at,
        lines: {
          create: [
            {
              productId: product.id,
              name: "HO live чай",
              unit: "pcs",
              qty: 1,
              listPrice: 12,
              price: 12,
              cashbackAmount: 0,
              taxPercent: 20,
              taxAmount: 2,
            },
          ],
        },
      },
      select: { id: true, number: true },
    });
    await prisma.stockMovement.create({
      data: {
        companyId: company.id,
        productId: product.id,
        kind: "ISSUE",
        status: "DONE",
        fromWarehouseId: shelf.id,
        qty: 1,
        saleId: sale.id,
        createdById: cashier.id,
        createdAt: input.at,
      },
    });
    return sale;
  }

  // Чек прошлого месяца — его отмену закрытие обязано запретить, и чек этого месяца —
  // он остаётся отменяемым.
  const past = await receipt({ number: 1, at: lastMonthDay(12) });
  const current = await receipt({ number: 2, at: new Date() });

  const cryptoOp = await prisma.companyCryptoOperation.create({
    data: {
      companyId: company.id,
      kind: "RECEIPT",
      coin: "BTC",
      amount: 0.01,
      rate: 90000,
      currency: "EUR",
      fiatAmount: 900,
      happenedAt: lastMonthDay(14),
      createdById: owner.id,
    },
    select: { id: true },
  });

  console.log(
    JSON.stringify(
      {
        owner: { username: owner.username, token: owner.token },
        advisor: { username: advisor.username, token: advisor.token },
        cashier: { username: cashier.username, token: cashier.token },
        companyId: company.id,
        productId: product.id,
        shelfId: shelf.id,
        sales: { past: past.id, current: current.id },
        cryptoOpId: cryptoOp.id,
        lastMonth: `${lastMonthDay(12).getUTCFullYear()}-${String(lastMonthDay(12).getUTCMonth() + 1).padStart(2, "0")}`,
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
