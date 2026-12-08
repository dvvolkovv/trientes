/**
 * Посев живого прогона слайса EO (события паспорта в оповещениях, ТЗ WPP 16.3).
 *
 * Своё: производитель-стюард с паспортом, сосед-продавец с предложением к тому же
 * паспорту, агентство-участник с открытым блоком «описание» (ED), полка с остатком,
 * поставщик с порталом и черновик заказа к нему, адрес оповещения у продавца и ключ API
 * с правом `events:read`. Живые записи прода не трогаем.
 *
 * Уборка — `scripts/eo-live-clean.ts`.
 */
import { prisma } from "../src/lib/prisma";
import { Prisma } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { apiKeyPrefix, generateApiKey, hashApiKey } from "../src/lib/merchant-api/keys";
import { sealWebhookSecret } from "../src/lib/automation/secret";
import { generateWebhookSecret } from "../src/lib/automation/webhooks";

const TAG = "eolive";
const dec = (v: number) => new Prisma.Decimal(v);

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5) },
  });
  return token;
}

async function main() {
  const hookUrl = process.argv.find((a) => a.startsWith("--hook="))?.slice(7) ?? null;

  const maker = await prisma.user.create({
    data: { username: `${TAG}_maker`, name: "EO производитель", preferredLocale: "ru" },
  });
  const seller = await prisma.user.create({
    data: { username: `${TAG}_seller`, name: "EO продавец", preferredLocale: "ru" },
  });
  const agency = await prisma.user.create({
    data: { username: `${TAG}_agency`, name: "EO агентство", preferredLocale: "ru" },
  });

  const company = (name: string, city: string, user: { id: string }) =>
    prisma.company.create({
      data: {
        ownerUserId: user.id,
        displayName: name,
        legalName: `${name} GmbH`,
        country: "AT",
        countryCode: "AT",
        city,
        status: "APPROVED",
        members: { create: { userId: user.id, role: "OWNER" } },
      },
    });

  const makerCo = await company("EO live производитель", "Graz", maker);
  const sellerCo = await company("EO live лавка", "Wien", seller);
  const agencyCo = await company("EO live агентство", "Linz", agency);

  const point = await prisma.companyPoint.create({
    data: {
      companyId: makerCo.id,
      name: "EO live точка",
      type: "SHOP",
      address: "Herrengasse 7",
      city: "Graz",
      countryCode: "AT",
      lat: 47.0708,
      lon: 15.4382,
      status: "APPROVED",
      timezone: "Europe/Vienna",
    },
  });
  const shelf = await prisma.warehouse.create({
    data: { companyId: makerCo.id, name: "EO live полка", kind: "SHELF", pointId: point.id, countryCode: "AT" },
  });

  const product = await prisma.product.create({
    data: {
      slug: `${TAG}-tea`,
      gtin: "5010029217186",
      name: "EO live чай",
      brand: "EO live",
      category: "food",
      language: "ru",
      description:
        "Паспорт живого прогона EO: его правку, новую версию и отзыв партии получают веером все причастные предприятия — стюард, продавцы и участники.",
      // Кадр обязан лежать в корне загрузок **этого предприятия** (правило BB): адрес
      // вида `/uploads/products/eo-live.jpg` форма отвергает `bad_media_url` — на этом
      // спотыкался и живой прогон EE.
      photos: [{ url: `/uploads/products/${makerCo.id}/eolive1.jpg`, label: "кадр прогона" }],
      attributes: [{ key: "weight", value: "250", unit: "g" }],
      createdByCompanyId: makerCo.id,
      ownerCompanyId: makerCo.id,
      publishedAt: new Date(),
      publishedById: maker.id,
      publishConsentVersion: "wpp-1",
    },
  });

  // Вариант модели: отзыв партии каскадит на него (DT), и событие должно уйти по каждому
  // затронутому паспорту — продавцу, у которого на витрине только вариант.
  const variant = await prisma.product.create({
    data: {
      slug: `${TAG}-tea-200`,
      name: "EO live чай · 200 г",
      category: "food",
      language: "ru",
      parentId: product.id,
      variantValues: [{ key: "weight", value: "200" }],
      description: "Вариант модели: отзыв партии каскадит на него, и событие уходит по каждому затронутому паспорту.",
      createdByCompanyId: makerCo.id,
      ownerCompanyId: makerCo.id,
      publishedAt: new Date(),
      publishedById: maker.id,
      publishConsentVersion: "wpp-1",
      photos: [],
    },
  });

  await prisma.productOffer.createMany({
    data: [
      { companyId: makerCo.id, productId: product.id, price: dec(9), currency: "EUR", unit: "pcs" },
      { companyId: sellerCo.id, productId: product.id, price: dec(11), currency: "EUR", unit: "pcs" },
      { companyId: sellerCo.id, productId: variant.id, price: dec(8), currency: "EUR", unit: "pcs" },
    ],
  });

  // Участник паспорта (ED): ему открыт блок «описание», и он тоже в веере.
  await prisma.productMember.create({
    data: { productId: product.id, companyId: agencyCo.id, blocks: ["description"], invitedById: maker.id },
  });

  // Остаток и движение к нему: сверка `stock-audit` считает остаток по движениям, и посев
  // строкой баланса дал бы ей дыру (дефект CK).
  await prisma.stockMovement.create({
    data: {
      companyId: makerCo.id,
      kind: "RECEIPT",
      status: "DONE",
      productId: product.id,
      toWarehouseId: shelf.id,
      qty: dec(10),
      createdById: maker.id,
    },
  });
  await prisma.stockBalance.create({ data: { warehouseId: shelf.id, productId: product.id, qty: dec(10) } });

  // Поставщик с порталом: заявка на закупку уходит событием **ему**.
  const supplier = await prisma.supplier.create({
    data: { companyId: makerCo.id, name: "EO live лавка", supplierCompanyId: sellerCo.id },
  });
  const order = await prisma.supplyOrder.create({
    data: {
      companyId: makerCo.id,
      supplierId: supplier.id,
      status: "DRAFT",
      warehouseId: shelf.id,
      createdById: maker.id,
      lines: { create: { productId: product.id, qty: dec(20), unit: "pcs" } },
    },
  });

  // Согласующий блока «описание» — сам владелец с правом решать свою правку: цепочка EE
  // иначе требует второго человека, а проверяем мы здесь событие о версии.
  await prisma.productBlockApprover.create({
    data: {
      productId: product.id,
      userId: maker.id,
      block: "description",
      step: 1,
      selfApprove: true,
    },
  });

  const key = generateApiKey();
  await prisma.merchantApiKey.create({
    data: {
      companyId: sellerCo.id,
      name: "EO live ключ событий",
      prefix: apiKeyPrefix(key),
      keyHash: hashApiKey(key),
      scopes: ["events:read"],
      createdById: seller.id,
    },
  });

  let hookId: string | null = null;
  let hookSecret: string | null = null;
  if (hookUrl) {
    hookSecret = generateWebhookSecret();
    const hook = await prisma.companyWebhook.create({
      data: {
        companyId: sellerCo.id,
        url: hookUrl,
        events: ["PASSPORT_UPDATED", "PASSPORT_RECALLED", "OFFER_PRICE_CHANGED", "STOCK_CHANGED"],
        secretSealed: sealWebhookSecret(hookSecret),
        createdById: seller.id,
      },
      select: { id: true },
    });
    hookId = hook.id;
  }

  console.log(
    JSON.stringify(
      {
        maker: { username: maker.username, companyId: makerCo.id, token: await session(maker.id) },
        seller: { username: seller.username, companyId: sellerCo.id, token: await session(seller.id) },
        agency: { username: agency.username, companyId: agencyCo.id, token: await session(agency.id) },
        product: { id: product.id, slug: product.slug },
        variant: { id: variant.id, slug: variant.slug },
        shelf: shelf.id,
        point: point.id,
        order: order.id,
        apiKey: key,
        hook: hookId ? { id: hookId, url: hookUrl, secret: hookSecret } : null,
      },
      null,
      2,
    ),
  );
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
