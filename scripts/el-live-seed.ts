/**
 * Посев живого прогона слайса EL (аналитика производителя, ТЗ WPP 12.8).
 *
 * Своё: предприятие-производитель, сосед-продавец, паспорт с вариантом, чеки обеих
 * сторон, отзывы и две полки. Живые объекты не трогаем — включать чужое согласие на
 * показ продаж ради прогона нельзя.
 */
import { prisma } from "../src/lib/prisma";
import { Prisma } from "@prisma/client";

const dec = (v: number) => new Prisma.Decimal(v);

async function sale(opts: {
  companyId: string;
  number: number;
  currency: string;
  warehouseId: string | null;
  pointId: string | null;
  status: "COMPLETED" | "CANCELLED";
  productId: string;
  name: string;
  qty: number;
  price: number;
  cashierId: string;
  daysAgo: number;
}) {
  const at = new Date(Date.now() - opts.daysAgo * 24 * 3600 * 1000);
  return prisma.sale.create({
    data: {
      companyId: opts.companyId,
      number: opts.number,
      currency: opts.currency,
      warehouseId: opts.warehouseId,
      pointId: opts.pointId,
      listTotal: dec(opts.qty * opts.price),
      total: dec(opts.qty * opts.price),
      cashbackTotal: dec(0),
      payment: "CASH",
      status: opts.status,
      cancelReason: opts.status === "CANCELLED" ? "посев прогона" : null,
      createdById: opts.cashierId,
      createdAt: at,
      lines: {
        create: {
          productId: opts.productId,
          name: opts.name,
          unit: "pcs",
          qty: dec(opts.qty),
          listPrice: dec(opts.price),
          price: dec(opts.price),
          cashbackAmount: dec(0),
        },
      },
    },
  });
}

async function main() {
  const tag = "ellive";
  const maker = await prisma.user.create({
    data: { username: `${tag}_maker`, name: "EL live maker", preferredLocale: "ru" },
  });
  const neighbour = await prisma.user.create({
    data: { username: `${tag}_neighbour`, name: "EL live neighbour", preferredLocale: "ru" },
  });
  // Товаровед производителя: право на паспорта есть, права на кассу и отчёты нет —
  // проверяем «деньги охраняются деньгами» (решение CN).
  const curator = await prisma.user.create({
    data: { username: `${tag}_curator`, name: "EL live curator", preferredLocale: "ru" },
  });
  const outsider = await prisma.user.create({
    data: { username: `${tag}_outsider`, name: "EL live outsider", preferredLocale: "ru" },
  });
  const buyer = await prisma.user.create({
    data: { username: `${tag}_buyer`, name: "EL live buyer", preferredLocale: "ru" },
  });

  const maкerCompany = await prisma.company.create({
    data: {
      ownerUserId: maker.id,
      displayName: "EL live мастерская",
      legalName: "EL live GmbH",
      country: "AT",
      countryCode: "AT",
      city: "Wien",
      status: "APPROVED",
      members: { create: { userId: maker.id, role: "OWNER" } },
    },
  });
  const role = await prisma.companyTeamRole.create({
    data: {
      companyId: maкerCompany.id,
      name: "Товаровед",
      permissions: { products: "EDIT" },
    },
  });
  await prisma.companyMember.create({
    data: { companyId: maкerCompany.id, userId: curator.id, role: "VIEWER", roleId: role.id },
  });

  const shopCompany = await prisma.company.create({
    data: {
      ownerUserId: neighbour.id,
      displayName: "EL live лавка соседа",
      legalName: "EL live soused s.r.o.",
      country: "CZ",
      countryCode: "CZ",
      city: "Praha",
      status: "APPROVED",
      members: { create: { userId: neighbour.id, role: "OWNER" } },
    },
  });

  const point = await prisma.companyPoint.create({
    data: {
      companyId: maкerCompany.id,
      name: "EL live салон",
      type: "SHOP",
      address: "Fleischmarkt 1",
      city: "Wien",
      countryCode: "AT",
      lat: 48.21,
      lon: 16.37,
      status: "APPROVED",
      timezone: "Europe/Vienna",
    },
  });
  const shelf = await prisma.warehouse.create({
    data: { companyId: maкerCompany.id, name: "EL live полка", kind: "SHELF", pointId: point.id, countryCode: "AT" },
  });
  const shopPoint = await prisma.companyPoint.create({
    data: {
      companyId: shopCompany.id,
      name: "EL live точка соседа",
      type: "SHOP",
      address: "Na Poříčí 2",
      city: "Praha",
      countryCode: "CZ",
      lat: 50.09,
      lon: 14.43,
      status: "APPROVED",
      timezone: "Europe/Prague",
    },
  });
  const shopShelf = await prisma.warehouse.create({
    data: { companyId: shopCompany.id, name: "EL live полка соседа", kind: "SHELF", pointId: shopPoint.id, countryCode: "CZ" },
  });

  const model = await prisma.product.create({
    data: {
      slug: `${tag}-lamp`,
      name: "EL live лампа",
      category: "electronics",
      language: "ru",
      description: "Паспорт живого прогона слайса EL: предприятия временные, числа настоящие.".repeat(2),
      createdByCompanyId: maкerCompany.id,
      ownerCompanyId: maкerCompany.id,
      publishedAt: new Date(),
      publishedById: maker.id,
      publishConsentVersion: "wpp-1",
      photos: [],
    },
  });
  const variant = await prisma.product.create({
    data: {
      slug: `${tag}-lamp-xl`,
      name: "EL live лампа · XL",
      category: "electronics",
      language: "ru",
      parentId: model.id,
      description: "Вариант живого прогона EL.",
      variantValues: [{ key: "size", value: "XL" }],
      createdByCompanyId: maкerCompany.id,
      ownerCompanyId: maкerCompany.id,
      publishedAt: new Date(),
      publishedById: maker.id,
      publishConsentVersion: "wpp-1",
      photos: [],
    },
  });
  // Бесхозный опубликованный паспорт: аналитики у него нет ни у кого (правило BE).
  const orphan = await prisma.product.create({
    data: {
      slug: `${tag}-orphan`,
      name: "EL live бесхозный",
      category: "electronics",
      language: "ru",
      description: "Бесхозный паспорт живого прогона EL.",
      createdByCompanyId: shopCompany.id,
      publishedAt: new Date(),
      photos: [],
    },
  });

  await prisma.productOffer.create({
    data: {
      companyId: maкerCompany.id,
      productId: model.id,
      price: dec(40),
      currency: "EUR",
      unit: "pcs",
      sellCountries: ["AT", "DE"],
      sellChannels: ["OFFLINE"],
    },
  });
  await prisma.productOffer.create({
    data: {
      companyId: maкerCompany.id,
      productId: variant.id,
      price: dec(55),
      currency: "EUR",
      unit: "pcs",
      sellCountries: ["AT"],
      sellChannels: ["OFFLINE"],
    },
  });
  // Сосед: согласия на показ продаж **нет** — его выручка производителю не видна.
  const shopOffer = await prisma.productOffer.create({
    data: {
      companyId: shopCompany.id,
      productId: model.id,
      price: dec(39),
      currency: "USD",
      unit: "pcs",
      sellCountries: ["CZ"],
      sellChannels: ["OFFLINE"],
      shareSalesWithOwner: false,
    },
  });
  await prisma.offerCountryTerms.create({
    data: { offerId: shopOffer.id, country: "CZ", price: dec(42), currency: "USD" },
  });

  await prisma.stockBalance.create({ data: { warehouseId: shelf.id, productId: model.id, qty: dec(5) } });
  await prisma.stockBalance.create({ data: { warehouseId: shopShelf.id, productId: model.id, qty: dec(3) } });

  await sale({
    companyId: maкerCompany.id, number: 1, currency: "EUR", warehouseId: shelf.id, pointId: point.id,
    status: "COMPLETED", productId: model.id, name: model.name, qty: 2, price: 40, cashierId: maker.id, daysAgo: 2,
  });
  await sale({
    companyId: maкerCompany.id, number: 2, currency: "EUR", warehouseId: shelf.id, pointId: point.id,
    status: "CANCELLED", productId: model.id, name: model.name, qty: 1, price: 40, cashierId: maker.id, daysAgo: 1,
  });
  // Продажа варианта: у модели она должна попасть в счёт семьи (DT).
  await sale({
    companyId: maкerCompany.id, number: 3, currency: "EUR", warehouseId: shelf.id, pointId: point.id,
    status: "COMPLETED", productId: variant.id, name: variant.name, qty: 1, price: 55, cashierId: maker.id, daysAgo: 3,
  });
  await sale({
    companyId: shopCompany.id, number: 1, currency: "USD", warehouseId: shopShelf.id, pointId: shopPoint.id,
    status: "COMPLETED", productId: model.id, name: model.name, qty: 4, price: 39, cashierId: neighbour.id, daysAgo: 4,
  });

  await prisma.productReview.create({
    data: {
      productId: model.id,
      companyId: shopCompany.id,
      userId: buyer.id,
      stars: 5,
      body: "Отзыв живого прогона EL.",
      proof: "SALE",
      purchasedAt: new Date(),
    },
  });
  await prisma.productReview.create({
    data: { productId: model.id, companyId: maкerCompany.id, userId: outsider.id, stars: 3, proof: "SALE" },
  });

  console.log(
    JSON.stringify(
      {
        makerId: maker.id,
        neighbourId: neighbour.id,
        curatorId: curator.id,
        outsiderId: outsider.id,
        makerCompanyId: maкerCompany.id,
        shopCompanyId: shopCompany.id,
        modelId: model.id,
        variantId: variant.id,
        orphanId: orphan.id,
        shopOfferId: shopOffer.id,
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
