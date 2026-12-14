/**
 * Посев живого прогона слайса GI (реферальные рекомендации).
 *
 * Заводит продавца с залистованным предприятием, опубликованный паспорт со ставкой
 * рекомендателю, второй паспорт **без** ставки (у него кнопки быть не должно),
 * рекомендателя и двух покупателей: одним проверяется закрепление и покупка, вторым —
 * «вторая ссылка на один товар». Уборка — `scripts/gi-live-clean.ts`.
 */
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";

const TAG = "gilive";

async function user(tag: string, first: string, last: string, pass: string) {
  return prisma.user.create({
    data: {
      username: `${TAG}_${tag}`,
      email: `${TAG}_${tag}@example.invalid`,
      firstName: first,
      lastName: last,
      passwordHash: pass,
      preferredLocale: "ru",
      emailVerified: new Date(),
      notifyTelegram: false,
      notifyEmail: true,
    },
    select: { id: true, username: true },
  });
}

async function session(userId: string, tag: string) {
  const row = await prisma.session.create({
    data: {
      userId,
      sessionToken: `${TAG}-${tag}-${Math.random().toString(36).slice(2)}`,
      expires: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
    select: { sessionToken: true },
  });
  return row.sessionToken;
}

async function main() {
  const pass = await hashPassword("gi-live-pass-2026");
  const seller = await user("seller", "Сергей", "Лавкин", pass);
  const rec = await user("rec", "Рита", "Советова", pass);
  const buyer = await user("buyer", "Борис", "Купцов", pass);
  const other = await user("other", "Ольга", "Вторая", pass);

  const company = await prisma.company.create({
    data: {
      ownerUserId: seller.id,
      legalName: `${TAG} лавка s.r.o.`,
      displayName: `${TAG} лавка`,
      countryCode: "CZ",
      city: "Praha",
      status: "APPROVED",
      returnDays: 14,
      members: { create: { userId: seller.id, role: "OWNER" } },
    },
    select: { id: true, displayName: true },
  });

  const point = await prisma.companyPoint.create({
    data: {
      companyId: company.id,
      name: `${TAG} точка`,
      type: "SHOP",
      status: "APPROVED",
      address: "Praha, Václavské náměstí 1",
      city: "Praha",
      countryCode: "CZ",
      lat: 50.0813,
      lon: 14.4262,
      timezone: "Europe/Prague",
    },
    select: { id: true },
  });

  const warehouse = await prisma.warehouse.create({
    data: { companyId: company.id, name: `${TAG} полка`, kind: "SHELF", pointId: point.id },
    select: { id: true },
  });

  // Паспорт со ставкой **у предложения**: своя ставка продавца сильнее ставки паспорта.
  const tea = await prisma.product.create({
    data: {
      slug: `${TAG}-tea`,
      name: `${TAG} чай зелёный`,
      kind: "GOODS",
      category: "food",
      language: "ru",
      description: "Зелёный чай крупным листом, развесной, из горной провинции. ".repeat(3),
      photos: [{ url: "/uploads/products/placeholder.jpg" }],
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      publishedAt: new Date(),
      publishConsentVersion: "wpp-1",
      // Умолчание владельца паспорта: ставка наследуется продавцами, у которых своей нет.
      referralPercent: "3.00",
    },
    select: { id: true, slug: true },
  });

  const teaOffer = await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: tea.id,
      price: "20.00",
      currency: "EUR",
      unit: "pcs",
      cashbackPercent: "3.00",
      referralPercent: "7.50",
      returnDays: 7,
    },
    select: { id: true },
  });

  await prisma.stockBalance.create({
    data: { warehouseId: warehouse.id, productId: tea.id, qty: "50" },
  });
  await prisma.stockMovement.create({
    data: {
      companyId: company.id,
      productId: tea.id,
      kind: "RECEIPT",
      status: "DONE",
      toWarehouseId: warehouse.id,
      qty: "50",
      note: "посев живого прогона GI",
    },
  });

  // Паспорт **без** ставки: ни у предложения, ни у паспорта — кнопки «Рекомендовать»
  // на его карточке быть не должно вовсе (правило BI).
  const jam = await prisma.product.create({
    data: {
      slug: `${TAG}-jam`,
      name: `${TAG} варенье`,
      kind: "GOODS",
      category: "food",
      language: "ru",
      description: "Варенье из горной малины, сваренное на меду, без сахара и загустителей. ".repeat(2),
      photos: [{ url: "/uploads/products/placeholder.jpg" }],
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      publishedAt: new Date(),
      publishConsentVersion: "wpp-1",
    },
    select: { id: true, slug: true },
  });
  await prisma.productOffer.create({
    data: { companyId: company.id, productId: jam.id, price: "9.00", currency: "EUR", unit: "pcs" },
  });

  console.log(
    JSON.stringify(
      {
        sellerId: seller.id,
        recId: rec.id,
        recUsername: rec.username,
        buyerId: buyer.id,
        otherId: other.id,
        companyId: company.id,
        pointId: point.id,
        warehouseId: warehouse.id,
        teaId: tea.id,
        teaSlug: tea.slug,
        teaOfferId: teaOffer.id,
        jamSlug: jam.slug,
        sessions: {
          seller: await session(seller.id, "seller"),
          rec: await session(rec.id, "rec"),
          buyer: await session(buyer.id, "buyer"),
          other: await session(other.id, "other"),
        },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
