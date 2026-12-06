/**
 * Посев живого прогона слайса DV (жизненный цикл паспорта и отзыв партии, ТЗ WPP 12.3).
 * Снимает `dv-live-clean.ts`.
 *
 *   npx tsx scripts/dv-live-seed.ts
 *
 * Своё предприятие — живых мерчантов прогон не трогает. Нужны: **хозяин** паспорта
 * (отзыв объявляет только он), сосед с предложением к тому же паспорту (его торговля
 * обязана погаснуть и вернуться подтверждением проверки), бесхозный паспорт (его
 * отзывает платформа), модератор очереди `products`, покупатель с привязанным чеком
 * (ему уходит оповещение) и новая модель, на которую можно показать заменой.
 */
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";
import { sealSecret } from "../src/lib/mfa/secret-store";

const TAG = "dvlive";
const PASSWORD = "dv-live-pass-4412";
const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
  "base64",
);

async function user(suffix: string, name: string, role: "USER" | "STAFF" = "USER", mfa = false) {
  const row = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      name,
      role,
      passwordHash: await hashPassword(PASSWORD),
      preferredLocale: "ru",
      accounts: { create: { provider: "credentials", providerAccountId: `${TAG}_${suffix}`, type: "credentials" } },
    },
    select: { id: true },
  });
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId: row.id, expires: new Date(Date.now() + 864e5), mfaAt: mfa ? new Date() : null },
  });
  return { id: row.id, token };
}

async function company(ownerId: string, suffix: string, label: string) {
  return prisma.company.create({
    data: {
      ownerUserId: ownerId,
      legalName: `${TAG} ${suffix} s.r.o.`,
      displayName: `${TAG} ${label}`,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Prague",
      address: "Dlouhá 14, 11000 Prague, Czechia",
      description: "Временное предприятие живого прогона DV.",
      category: "shop",
      timezone: "Europe/Prague",
      members: { create: [{ userId: ownerId, role: "OWNER" }] },
    },
    select: { id: true },
  });
}

async function main() {
  const maker = await user("maker", "DV live manufacturer");
  const seller = await user("seller", "DV live seller");
  const buyer = await user("buyer", "DV live buyer");
  const mod = await user("mod", "DV live moderator", "STAFF", true);

  await prisma.staffMember.create({
    data: {
      userId: mod.id,
      title: "DV live reviewer",
      invitedById: maker.id,
      accessReviewAt: new Date(Date.now() + 180 * 864e5),
    },
  });
  await prisma.staffGrant.create({ data: { userId: mod.id, queue: "products", level: "APPROVE" } });
  await prisma.staffMfa.create({
    data: { userId: mod.id, kind: "TOTP", secretEnc: sealSecret(randomBytes(20)), confirmedAt: new Date() },
  });

  const factory = await company(maker.id, "factory", "завод");
  const shop = await company(seller.id, "shop", "лавка");

  const point = await prisma.companyPoint.create({
    data: {
      companyId: shop.id,
      type: "SHOP",
      name: `${TAG} полка в центре`,
      status: "APPROVED",
      countryCode: "CZ",
      city: "Prague",
      address: "Dlouhá 14",
      lat: 50.0885,
      lon: 14.4245,
      timezone: "Europe/Prague",
    },
    select: { id: true },
  });
  const shelf = await prisma.warehouse.create({
    data: { companyId: shop.id, kind: "SHELF", name: `${TAG} полка`, pointId: point.id },
    select: { id: true },
  });

  const dir = join(ROOT, factory.id);
  await mkdir(dir, { recursive: true });
  const photo = `${randomBytes(16).toString("hex")}.png`;
  await writeFile(join(dir, photo), PNG);
  const url = `/uploads/products/${factory.id}/${photo}`;

  const owned = await prisma.product.create({
    data: {
      slug: `${TAG}-kettle`,
      kind: "GOODS",
      category: "home",
      language: "ru",
      name: `${TAG} чайник электрический`,
      brand: `${TAG} works`,
      description:
        "Чайник на тысячу восемьсот ватт с корпусом из нержавеющей стали, объём один литр семь десятых, автоотключение по закипанию и защита от включения без воды.",
      usage: "Наполнять до отметки, не кипятить без воды.",
      photos: [{ url }],
      createdByCompanyId: factory.id,
      ownerCompanyId: factory.id,
      publishedAt: new Date(),
      publishedById: maker.id,
      publishConsentVersion: "wpp-1",
    } as never,
    select: { id: true, slug: true },
  });

  // Новая модель — на неё показываем заменой.
  const next = await prisma.product.create({
    data: {
      slug: `${TAG}-kettle-2`,
      kind: "GOODS",
      category: "home",
      language: "ru",
      name: `${TAG} чайник электрический, вторая версия`,
      brand: `${TAG} works`,
      description:
        "Та же мощность и объём, но корпус с двойной стенкой и новый термостат: вода не остывает так быстро, а корпус не нагревается снаружи.",
      photos: [{ url }],
      createdByCompanyId: factory.id,
      ownerCompanyId: factory.id,
      publishedAt: new Date(),
      publishedById: maker.id,
      publishConsentVersion: "wpp-1",
    } as never,
    select: { id: true, slug: true },
  });

  // Бесхозный паспорт: отзыв по нему объявляет платформа, а не любой из продавцов.
  const orphan = await prisma.product.create({
    data: {
      slug: `${TAG}-lamp`,
      kind: "GOODS",
      category: "home",
      language: "ru",
      name: `${TAG} лампа настольная`,
      description:
        "Настольная лампа с поворотным кронштейном и цоколем E27, основание металлическое, кабель два метра с выключателем на шнуре.",
      photos: [{ url }],
      createdByCompanyId: shop.id,
      publishedAt: new Date(),
      publishedById: seller.id,
      publishConsentVersion: "wpp-1",
    } as never,
    select: { id: true, slug: true },
  });

  // Предложения двух продавцов к хозяйскому паспорту: оба обязаны погаснуть при отзыве.
  const shopOffer = await prisma.productOffer.create({
    data: { companyId: shop.id, productId: owned.id, price: "39.90", currency: "EUR", unit: "pcs" },
    select: { id: true },
  });
  await prisma.productOffer.create({
    data: { companyId: factory.id, productId: owned.id, price: "44.00", currency: "EUR", unit: "pcs" },
  });
  await prisma.productOffer.create({
    data: { companyId: shop.id, productId: orphan.id, price: "15.00", currency: "EUR", unit: "pcs" },
  });

  // Остаток на полке — чтобы «где взять» показывало место до отзыва.
  await prisma.stockBalance.create({ data: { warehouseId: shelf.id, productId: owned.id, qty: "6" } });
  await prisma.stockMovement.create({
    data: {
      companyId: shop.id,
      productId: owned.id,
      kind: "RECEIPT",
      status: "DONE",
      qty: "6",
      toWarehouseId: shelf.id,
      note: "посев DV",
    },
  });

  // Покупатель с привязанным чеком: ему уходит оповещение об отзыве.
  const sale = await prisma.sale.create({
    data: {
      companyId: shop.id,
      number: 9001,
      warehouseId: shelf.id,
      pointId: point.id,
      currency: "EUR",
      listTotal: "39.90",
      total: "39.90",
      cashbackTotal: "0",
      taxTotal: "0",
      taxRegime: "UNSPECIFIED",
      payment: "CASH",
      status: "COMPLETED",
      buyerUserId: buyer.id,
      buyerClaimedAt: new Date(),
      createdById: seller.id,
      lines: {
        create: [
          {
            productId: owned.id,
            name: `${TAG} чайник электрический`,
            unit: "pcs",
            qty: "1",
            listPrice: "39.90",
            price: "39.90",
            cashbackPercent: null,
            cashbackAmount: "0",
            taxPercent: null,
            taxAmount: "0",
          },
        ],
      },
    },
    select: { id: true },
  });

  console.log(
    JSON.stringify(
      {
        factoryCompanyId: factory.id,
        shopCompanyId: shop.id,
        maker: { id: maker.id, token: maker.token, username: `${TAG}_maker` },
        seller: { id: seller.id, token: seller.token, username: `${TAG}_seller` },
        buyer: { id: buyer.id, token: buyer.token },
        mod: { id: mod.id, token: mod.token },
        password: PASSWORD,
        owned,
        next,
        orphan,
        shopOfferId: shopOffer.id,
        shelfId: shelf.id,
        pointId: point.id,
        saleId: sale.id,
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
