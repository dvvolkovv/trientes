/**
 * Посев живого прогона слайса EQ (оптовый прайс производителя, ТЗ WPP 18): предприятие
 * производителя с опубликованным паспортом, продавец-дилер с предложением, продавец без
 * основания покупать, сотрудник без права на цену, склад и поставщик с порталом (чтобы
 * проверить пункт 4 ТЗ — заказ считается по прайсу).
 *
 * Уборка — `scripts/eq-live-clean.ts`. Живые записи не трогаем: прогон идёт на своём.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

const TAG = "eqlive";

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5) },
  });
  return token;
}

async function company(ownerUserId: string, suffix: string, display: string, country = "CZ") {
  return prisma.company.create({
    data: {
      ownerUserId,
      legalName: `${TAG} ${suffix} s.r.o.`,
      displayName: display,
      country,
      countryCode: country,
      city: country === "CH" ? "Zürich" : "Praha",
      status: "APPROVED",
      timezone: country === "CH" ? "Europe/Zurich" : "Europe/Prague",
      members: { create: { userId: ownerUserId, role: "OWNER" } },
    },
  });
}

async function main() {
  const maker = await prisma.user.create({
    data: { username: `${TAG}_maker`, name: "EQ производитель", preferredLocale: "ru", role: "USER" },
  });
  const dealer = await prisma.user.create({
    data: { username: `${TAG}_dealer`, name: "EQ дилер", preferredLocale: "ru", role: "USER" },
  });
  const outsider = await prisma.user.create({
    data: { username: `${TAG}_outsider`, name: "EQ посторонний", preferredLocale: "ru", role: "USER" },
  });
  const clerk = await prisma.user.create({
    data: { username: `${TAG}_clerk`, name: "EQ кладовщик", preferredLocale: "ru", role: "USER" },
  });

  const makerCo = await company(maker.id, "brand", `${TAG} производитель`);
  const dealerCo = await company(dealer.id, "dealer", `${TAG} дилерский магазин`);
  const outsiderCo = await company(outsider.id, "outside", `${TAG} посторонняя лавка`);

  // Кладовщик у дилера: роль без права на цену и без права на поставки — он не должен
  // ни видеть прайс (`pricing: VIEW`), ни торговаться (`supply: EDIT`).
  const role = await prisma.companyTeamRole.create({
    data: {
      companyId: dealerCo.id,
      name: "Кладовщик",
      permissions: { warehouses: "EDIT", products: "VIEW" } as never,
    },
  });
  await prisma.companyMember.create({
    data: { companyId: dealerCo.id, userId: clerk.id, role: "VIEWER", roleId: role.id },
  });

  const product = await prisma.product.create({
    data: {
      slug: `${TAG}-tea`,
      name: `${TAG} чай зелёный`,
      kind: "GOODS",
      category: "food",
      language: "ru",
      brand: "EQ Brand",
      description:
        "Зелёный чай крупнолистовой. Этот текст набран ради живого прогона оптового прайса производителя и будет убран вместе с записью.",
      photos: [{ url: `/uploads/products/${makerCo.id}/eqlivetea.jpg` }] as never,
      createdByCompanyId: makerCo.id,
      ownerCompanyId: makerCo.id,
      publishedAt: new Date(),
      publishedById: maker.id,
      publishConsentVersion: "wpp-1",
      sellerAccess: "OPEN",
    },
  });

  // У дилера есть основание покупать: своё предложение к паспорту и место в списке дилеров.
  await prisma.productOffer.create({
    data: {
      companyId: dealerCo.id,
      productId: product.id,
      price: "120",
      currency: "EUR",
      unit: "pcs",
      status: "ACTIVE",
    },
  });
  await prisma.companyDealer.create({
    data: { ownerCompanyId: makerCo.id, dealerCompanyId: dealerCo.id, addedById: maker.id },
  });

  // Склад дилера и поставщик-производитель с порталом: по пункту 4 ТЗ строка заказа без
  // цены обязана посчитаться по действующему прайсу.
  const point = await prisma.companyPoint.create({
    data: {
      companyId: dealerCo.id,
      name: `${TAG} лавка`,
      type: "SHOP",
      status: "APPROVED",
      lat: 50.087,
      lon: 14.421,
      city: "Praha",
      countryCode: "CZ",
      address: "Praha",
      timezone: "Europe/Prague",
    },
  });
  const shelf = await prisma.warehouse.create({
    data: { companyId: dealerCo.id, name: `${TAG} полка`, kind: "SHELF", pointId: point.id },
  });
  const supplier = await prisma.supplier.create({
    data: { companyId: dealerCo.id, name: `${TAG} производитель`, supplierCompanyId: makerCo.id },
  });
  const order = await prisma.supplyOrder.create({
    data: {
      companyId: dealerCo.id,
      supplierId: supplier.id,
      warehouseId: shelf.id,
      currency: "EUR",
      status: "DRAFT",
      createdById: dealer.id,
    },
  });

  console.log(
    JSON.stringify(
      {
        maker: { id: maker.id, session: await session(maker.id), companyId: makerCo.id },
        dealer: { id: dealer.id, session: await session(dealer.id), companyId: dealerCo.id },
        outsider: { id: outsider.id, session: await session(outsider.id), companyId: outsiderCo.id },
        clerk: { id: clerk.id, session: await session(clerk.id) },
        product: { id: product.id, slug: product.slug },
        order: { id: order.id },
        shelf: { id: shelf.id },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
