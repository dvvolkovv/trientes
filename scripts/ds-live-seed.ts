/**
 * Посев живого прогона слайса DS (карточка покупателя по разделу 10). Снимает
 * `ds-live-clean.ts`.
 *
 *   npx tsx scripts/ds-live-seed.ts
 *
 * Своё предприятие — живых мерчантов прогон не трогает. Нужны разом: товар у двух
 * продавцов (чтобы проверить ведущее предложение и `?from=`), полки с координатами в
 * двух городах (расстояние и порядок по нему), занятие со слотом (главное действие
 * «Записаться»), паспорт без предложений (действия быть не должно) и правки в истории.
 */
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";

const TAG = "dslive";
const PASSWORD = "ds-live-pass-4417";
const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
  "base64",
);

async function user(suffix: string, name: string) {
  const row = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      name,
      passwordHash: await hashPassword(PASSWORD),
      preferredLocale: "ru",
      accounts: { create: { provider: "credentials", providerAccountId: `${TAG}_${suffix}`, type: "credentials" } },
    },
    select: { id: true },
  });
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId: row.id, expires: new Date(Date.now() + 864e5) },
  });
  return { id: row.id, token };
}

async function main() {
  const owner = await user("owner", "DS live owner");
  const rival = await user("rival", "DS live rival");

  // Монеты продавца: у предприятия без ссылки оплаты блок монет показывает его
  // собственные отметки (правило `coinSourceFor`).
  const coins = await prisma.coin.findMany({
    where: { symbol: { in: ["BTC", "ETH"] }, isActive: true },
    select: { id: true, symbol: true },
    take: 2,
  });

  const mine = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} s.r.o.`,
      displayName: `${TAG} лавка`,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Prague",
      address: "Dlouhá 14, 11000 Prague, Czechia",
      description: "Временное предприятие живого прогона DS.",
      category: "grocery",
      timezone: "Europe/Prague",
      cashbackBasePercent: 3,
      acceptedCoinIds: coins.map((c) => c.id),
      members: { create: [{ userId: owner.id, role: "OWNER" }] },
    },
    select: { id: true },
  });

  const other = await prisma.company.create({
    data: {
      ownerUserId: rival.id,
      legalName: `${TAG} rival s.r.o.`,
      displayName: `${TAG} конкурент`,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Brno",
      address: "Masarykova 1, Brno",
      description: "Второй продавец того же товара.",
      timezone: "Europe/Prague",
      members: { create: [{ userId: rival.id, role: "OWNER" }] },
    },
    select: { id: true },
  });

  const near = await prisma.companyPoint.create({
    data: {
      companyId: mine.id,
      name: `${TAG} лавка на Длоугой`,
      type: "SHOP",
      status: "APPROVED",
      countryCode: "CZ",
      city: "Prague",
      address: "Dlouhá 14",
      lat: 50.0885,
      lon: 14.4235,
      timezone: "Europe/Prague",
    },
    select: { id: true },
  });
  const far = await prisma.companyPoint.create({
    data: {
      companyId: other.id,
      name: `${TAG} лавка в Брно`,
      type: "SHOP",
      status: "APPROVED",
      countryCode: "CZ",
      city: "Brno",
      address: "Masarykova 1",
      lat: 49.1951,
      lon: 16.6068,
      timezone: "Europe/Prague",
    },
    select: { id: true },
  });

  const dir = join(ROOT, mine.id);
  await mkdir(dir, { recursive: true });
  const photo = `${randomBytes(16).toString("hex")}.png`;
  await writeFile(join(dir, photo), PNG);
  const url = `/uploads/products/${mine.id}/${photo}`;

  const tea = await prisma.product.create({
    data: {
      slug: `${TAG}-tea`,
      kind: "GOODS",
      name: `${TAG} чай зелёный`,
      brand: `${TAG} studio`,
      category: "food",
      language: "ru",
      description:
        "Зелёный чай крупным листом, сбор весенний, пачка сто грамм. Заваривается водой восемьдесят градусов, выдерживает четыре залива.",
      usage: "Одну чайную ложку на двести миллилитров, настаивать две минуты.",
      photos: [{ url }],
      attributes: [{ key: "netWeight", value: "100", unit: "g" }],
      createdByCompanyId: mine.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
    select: { id: true, slug: true },
  });

  // История паспорта: завели и дополнили — публичный блок 9 карточки.
  await prisma.productEdit.create({
    data: { productId: tea.id, companyId: mine.id, userId: owner.id, field: "created", after: {} },
  });
  await prisma.productEdit.create({
    data: { productId: tea.id, companyId: other.id, userId: rival.id, field: "description", after: {} },
  });

  const mineOffer = await prisma.productOffer.create({
    data: {
      companyId: mine.id,
      productId: tea.id,
      price: 9,
      currency: "EUR",
      unit: "pcs",
      cashbackPercent: 5,
      status: "ACTIVE",
    },
    select: { id: true },
  });
  await prisma.productOffer.create({
    data: { companyId: other.id, productId: tea.id, price: 11, currency: "EUR", unit: "pcs", status: "ACTIVE" },
  });

  // Полки с остатком: «где есть рядом» считается по ним.
  for (const [company, point, qty] of [
    [mine.id, near.id, 7],
    [other.id, far.id, 4],
  ] as const) {
    const shelf = await prisma.warehouse.create({
      data: { companyId: company, name: `${TAG} полка`, kind: "SHELF", pointId: point },
      select: { id: true },
    });
    await prisma.stockBalance.create({ data: { warehouseId: shelf.id, productId: tea.id, qty } });
  }

  // Занятие: главное действие «Записаться» ведёт в расписание.
  const yoga = await prisma.product.create({
    data: {
      slug: `${TAG}-hatha`,
      kind: "CLASS",
      name: `${TAG} хатха-йога`,
      category: "services",
      language: "ru",
      description: "Спокойная практика на час: дыхание, вытяжение и простые асаны.",
      photos: [{ url }],
      createdByCompanyId: mine.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
    select: { id: true, slug: true },
  });
  const yogaOffer = await prisma.productOffer.create({
    data: { companyId: mine.id, productId: yoga.id, price: 20, currency: "EUR", unit: "place", status: "ACTIVE" },
    select: { id: true },
  });
  const starts = new Date(Date.now() + 2 * 864e5);
  await prisma.classSlot.create({
    data: {
      offerId: yogaOffer.id,
      companyId: mine.id,
      productId: yoga.id,
      startsAt: starts,
      endsAt: new Date(starts.getTime() + 3600_000),
      timezone: "Europe/Prague",
      capacity: 12,
      pointId: near.id,
      createdById: owner.id,
    },
  });

  // Паспорт без предложений: ни блока цены, ни действия, ни полосы снизу.
  const lonely = await prisma.product.create({
    data: {
      slug: `${TAG}-lonely`,
      kind: "GOODS",
      name: `${TAG} мёд липовый`,
      category: "food",
      language: "ru",
      description: "Липовый мёд, банка пятьсот грамм. Пока его никто не продаёт.",
      photos: [{ url }],
      createdByCompanyId: mine.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
    select: { id: true, slug: true },
  });

  console.log(
    JSON.stringify(
      {
        password: PASSWORD,
        tokens: { owner: owner.token, rival: rival.token },
        companies: { mine: mine.id, other: other.id },
        points: { near: near.id, far: far.id },
        products: { tea, yoga, lonely },
        offers: { mine: mineOffer.id },
        coins: coins.map((c) => c.symbol),
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
