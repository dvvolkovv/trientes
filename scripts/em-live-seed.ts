/**
 * Посев живого прогона слайса EM (открытый API паспорта, ТЗ 16).
 *
 * Своё: предприятие-продавец, опубликованный паспорт со штрихкодом, вариант, услуга без
 * остатка, черновик, снятый надзором паспорт, отзыв, полка с остатком и ключ API с
 * правами. Живые объекты прода не трогаем.
 */
import { prisma } from "../src/lib/prisma";
import { Prisma } from "@prisma/client";
import { apiKeyPrefix, generateApiKey, hashApiKey } from "../src/lib/merchant-api/keys";

const dec = (v: number) => new Prisma.Decimal(v);
const tag = "emlive";

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${tag}_owner`, name: "EM live owner", preferredLocale: "ru" },
  });
  const buyer = await prisma.user.create({
    data: { username: `${tag}_buyer`, name: "EM live buyer", preferredLocale: "ru" },
  });

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      displayName: "EM live лавка",
      legalName: "EM live GmbH",
      country: "AT",
      countryCode: "AT",
      city: "Wien",
      status: "APPROVED",
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });
  const point = await prisma.companyPoint.create({
    data: {
      companyId: company.id,
      name: "EM live точка",
      type: "SHOP",
      address: "Fleischmarkt 3",
      city: "Wien",
      countryCode: "AT",
      lat: 48.2106,
      lon: 16.3769,
      status: "APPROVED",
      timezone: "Europe/Vienna",
    },
  });
  const shelf = await prisma.warehouse.create({
    data: { companyId: company.id, name: "EM live полка", kind: "SHELF", pointId: point.id, countryCode: "AT" },
  });

  // Паспорт с настоящим штрихкодом Coca-Cola не берём: он занят живым паспортом CS.
  // 4006381333931 — проверочный код Faber-Castell из тестов, контрольная цифра сходится.
  const model = await prisma.product.create({
    data: {
      slug: `${tag}-tea`,
      gtin: "4006381333931",
      name: "EM live чай",
      brand: "EM live",
      manufacturerName: "EM live GmbH",
      category: "food",
      language: "ru",
      description:
        "Паспорт живого прогона слайса EM: открытый API читает ровно то, что видит покупатель на странице.",
      usage: "Заварить и выпить.",
      attributes: [{ key: "weight", value: "250", unit: "g" }],
      photos: [{ url: "/uploads/products/em-live.jpg", label: "кадр прогона" }],
      documents: [{ kind: "manual", url: "/uploads/products/em-live.pdf", label: "Инструкция" }],
      warrantyMonths: 24,
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
  });
  const variant = await prisma.product.create({
    data: {
      slug: `${tag}-tea-500`,
      name: "EM live чай · 500 г",
      category: "food",
      language: "ru",
      parentId: model.id,
      description: "Вариант живого прогона EM.",
      variantValues: [{ key: "weight", value: "500" }],
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
      photos: [],
    },
  });
  const service = await prisma.product.create({
    data: {
      slug: `${tag}-tasting`,
      name: "EM live дегустация",
      kind: "SERVICE",
      category: "services",
      language: "ru",
      description: "Услуга живого прогона EM: наличия у неё нет вовсе, и в API это `null`.",
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
      photos: [],
    },
  });
  const draft = await prisma.product.create({
    data: {
      slug: `${tag}-draft`,
      name: "EM live черновик",
      category: "food",
      language: "ru",
      description: "Черновик живого прогона EM: снаружи его нет.",
      createdByCompanyId: company.id,
      photos: [],
    },
  });
  const suspended = await prisma.product.create({
    data: {
      slug: `${tag}-suspended`,
      gtin: "0012345678905",
      name: "EM live снятый",
      category: "food",
      language: "ru",
      description: "Снятый надзором паспорт живого прогона EM.",
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
      suspendedAt: new Date(),
      suspendReason: "посев живого прогона EM",
      photos: [],
    },
  });

  for (const [productId, price, unit] of [
    [model.id, 9.5, "pcs"],
    [variant.id, 17, "pcs"],
    [service.id, 25, "service"],
  ] as const) {
    await prisma.productOffer.create({
      data: {
        companyId: company.id,
        productId,
        price: dec(price),
        currency: "EUR",
        unit,
        cashbackPercent: dec(3),
        sellCountries: ["AT", "DE"],
        sellChannels: ["OFFLINE"],
        returnDays: 30,
        warrantyMonths: 36,
      },
    });
  }

  await prisma.stockMovement.create({
    data: {
      companyId: company.id,
      kind: "RECEIPT",
      status: "DONE",
      productId: model.id,
      toWarehouseId: shelf.id,
      qty: dec(12),
      createdById: owner.id,
    },
  });
  await prisma.stockBalance.create({
    data: { warehouseId: shelf.id, productId: model.id, qty: dec(12) },
  });

  await prisma.productReview.create({
    data: { productId: model.id, companyId: company.id, userId: buyer.id, stars: 4, proof: "SALE" },
  });

  const token = generateApiKey();
  await prisma.merchantApiKey.create({
    data: {
      companyId: company.id,
      name: "EM live ключ",
      prefix: apiKeyPrefix(token),
      keyHash: hashApiKey(token),
      scopes: ["sales:read", "catalogue:read"],
      createdById: owner.id,
    },
  });
  const tokenNoScope = generateApiKey();
  await prisma.merchantApiKey.create({
    data: {
      companyId: company.id,
      name: "EM live ключ без права",
      prefix: apiKeyPrefix(tokenNoScope),
      keyHash: hashApiKey(tokenNoScope),
      scopes: ["sales:read"],
      createdById: owner.id,
    },
  });

  console.log(
    JSON.stringify(
      {
        owner: owner.username,
        company: company.id,
        model: { id: model.id, slug: model.slug, gtin: model.gtin },
        variant: variant.slug,
        service: service.slug,
        draft: draft.slug,
        suspended: { slug: suspended.slug, gtin: suspended.gtin },
        token,
        tokenNoScope,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
