/**
 * Посев живого прогона слайса EN (запись через API: предложения, цены, остатки, заявка
 * на продажу).
 *
 * Своё: предприятие-продавец с полкой и оптовым складом, опубликованный товар со
 * штрихкодом, **занятие с живыми условиями** (абонемент, трансляция, срок отмены — их
 * частичная запись не должна стирать), чужое предприятие с паспортом в режиме «по
 * заявке», и три ключа: с правами записи, без них и отозванный. Живые объекты прода не
 * трогаем.
 */
import { prisma } from "../src/lib/prisma";
import { Prisma } from "@prisma/client";
import { apiKeyPrefix, generateApiKey, hashApiKey } from "../src/lib/merchant-api/keys";

const dec = (v: number) => new Prisma.Decimal(v);
const tag = "enlive";

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${tag}_owner`, name: "EN live owner", preferredLocale: "ru" },
  });
  const maker = await prisma.user.create({
    data: { username: `${tag}_maker`, name: "EN live maker", preferredLocale: "ru" },
  });

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      displayName: "EN live лавка",
      legalName: "EN live GmbH",
      country: "AT",
      countryCode: "AT",
      city: "Wien",
      status: "APPROVED",
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });
  const other = await prisma.company.create({
    data: {
      ownerUserId: maker.id,
      displayName: "EN live производитель",
      legalName: "EN live Maker GmbH",
      country: "AT",
      countryCode: "AT",
      city: "Graz",
      status: "APPROVED",
      members: { create: { userId: maker.id, role: "OWNER" } },
    },
  });

  const point = await prisma.companyPoint.create({
    data: {
      companyId: company.id,
      name: "EN live точка",
      type: "SHOP",
      address: "Fleischmarkt 5",
      city: "Wien",
      countryCode: "AT",
      lat: 48.2107,
      lon: 16.377,
      status: "APPROVED",
      timezone: "Europe/Vienna",
    },
  });
  const shelf = await prisma.warehouse.create({
    data: { companyId: company.id, name: "EN live полка", kind: "SHELF", pointId: point.id, countryCode: "AT" },
  });
  const depot = await prisma.warehouse.create({
    data: { companyId: company.id, name: "EN live склад", kind: "WHOLESALE", countryCode: "AT" },
  });

  const base = {
    category: "food",
    language: "ru",
    createdByCompanyId: company.id,
    ownerCompanyId: company.id,
    publishedAt: new Date(),
    publishedById: owner.id,
    publishConsentVersion: "wpp-1",
  } as const;

  const goods = await prisma.product.create({
    data: {
      ...base,
      slug: `${tag}-tea`,
      // 5010029217186 — проверочный EAN-13 из тестов проекта, контрольная цифра сходится.
      gtin: "5010029217186",
      name: "EN live чай",
      brand: "EN live",
      description:
        "Товар живого прогона EN: цену и остаток ему ставит учётная система через открытый API, теми же функциями, что кабинет.",
      photos: [{ url: "/uploads/products/en-live.jpg", label: "кадр прогона" }],
      attributes: [{ key: "weight", value: "250", unit: "g" }],
    },
  });

  const klass = await prisma.product.create({
    data: {
      ...base,
      slug: `${tag}-class`,
      name: "EN live занятие",
      kind: "CLASS",
      category: "services",
      description:
        "Занятие живого прогона EN: у его предложения живут условия абонемента, трансляции и отмены — частичная запись не должна их стереть.",
      photos: [],
    },
  });

  // Чужой паспорт в режиме «по заявке»: ключ нашего предприятия обязан получить отказ с
  // кодом, а не тихо поставить цену (решение EF).
  const guarded = await prisma.product.create({
    data: {
      slug: `${tag}-guarded`,
      name: "EN live товар производителя",
      category: "food",
      language: "ru",
      description: "Паспорт производителя в режиме «по заявке»: подключение требует разрешения.",
      createdByCompanyId: other.id,
      ownerCompanyId: other.id,
      publishedAt: new Date(),
      publishedById: maker.id,
      publishConsentVersion: "wpp-1",
      sellerAccess: "ON_REQUEST",
      photos: [],
    },
  });

  // Предложение занятия со всеми условиями: ровно то, что проверяет частичный PUT.
  await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: klass.id,
      price: dec(18),
      currency: "EUR",
      unit: "place",
      cashbackPercent: dec(3),
      taxPercent: dec(20),
      saleRules: "Приходите за десять минут",
      passVisits: 10,
      passValidDays: 60,
      livePlatform: "zoom",
      liveUrl: "https://zoom.us/j/9999999999",
      liveOpensMin: 15,
      cancelCutoffHours: 24,
      cancelPolicy: "Позже срока место держим за вами",
      warrantyMonths: 12,
      returnDays: 14,
      sellCountries: ["AT"],
      sellChannels: ["OFFLINE", "ONLINE"],
    },
  });

  // Остаток, с которого есть что списывать, и движение к нему: сверка `stock-audit`
  // считает остаток по движениям, и посев строкой баланса дал бы ей дыру (дефект CK).
  await prisma.stockMovement.create({
    data: {
      companyId: company.id,
      kind: "RECEIPT",
      status: "DONE",
      productId: goods.id,
      toWarehouseId: shelf.id,
      qty: dec(10),
      createdById: owner.id,
    },
  });
  await prisma.stockBalance.create({ data: { warehouseId: shelf.id, productId: goods.id, qty: dec(10) } });

  const write = generateApiKey();
  await prisma.merchantApiKey.create({
    data: {
      companyId: company.id,
      name: "EN live ключ записи",
      prefix: apiKeyPrefix(write),
      keyHash: hashApiKey(write),
      scopes: ["catalogue:read", "offers:write", "stock:write"],
      createdById: owner.id,
    },
  });
  const readOnly = generateApiKey();
  await prisma.merchantApiKey.create({
    data: {
      companyId: company.id,
      name: "EN live ключ чтения",
      prefix: apiKeyPrefix(readOnly),
      keyHash: hashApiKey(readOnly),
      scopes: ["catalogue:read"],
      createdById: owner.id,
    },
  });
  const revoked = generateApiKey();
  await prisma.merchantApiKey.create({
    data: {
      companyId: company.id,
      name: "EN live ключ отозванный",
      prefix: apiKeyPrefix(revoked),
      keyHash: hashApiKey(revoked),
      scopes: ["offers:write", "stock:write"],
      createdById: owner.id,
      revokedAt: new Date(),
      revokeReason: "посев живого прогона EN",
    },
  });

  console.log(
    JSON.stringify(
      {
        companyId: company.id,
        otherCompanyId: other.id,
        shelfId: shelf.id,
        depotId: depot.id,
        goods: { id: goods.id, slug: goods.slug, gtin: goods.gtin },
        klass: { id: klass.id, slug: klass.slug },
        guarded: { id: guarded.id, slug: guarded.slug },
        keys: { write, readOnly, revoked },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
