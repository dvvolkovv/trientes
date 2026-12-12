/**
 * Посев живого прогона слайса FX (порядок создания паспорта: чьё это, направление, шаги).
 * Снимает `fx-live-clean.ts`.
 *
 *   npx tsx scripts/fx-live-seed.ts
 *
 * Два своих предприятия с разным родом занятий: магазин (товары) и студия (занятия) —
 * жалоба владельца про «йогу в категориях у магазина» проверяется только так. Живых
 * мерчантов прогон не трогает.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";

const TAG = "fxlive";
const PASSWORD = "fx-live-pass-5512";

async function user(suffix: string, name: string) {
  const hash = await hashPassword(PASSWORD);
  const row = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      name,
      role: "USER",
      passwordHash: hash,
      preferredLocale: "ru",
      accounts: { create: { provider: "credentials", providerAccountId: `${TAG}_${suffix}`, type: "credentials" } },
    },
    select: { id: true },
  });
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({ data: { sessionToken: token, userId: row.id, expires: new Date(Date.now() + 864e5) } });
  return { id: row.id, token };
}

async function company(ownerId: string, suffix: string, display: string, category: string, industry: string | null) {
  return prisma.company.create({
    data: {
      ownerUserId: ownerId,
      legalName: `${TAG} ${suffix} s.r.o.`,
      displayName: display,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Prague",
      address: "Dlouhá 14, 11000 Prague, Czechia",
      description: "Временное предприятие живого прогона FX.",
      category,
      industry,
      timezone: "Europe/Prague",
      members: { create: [{ userId: ownerId, role: "OWNER" }] },
    },
    select: { id: true },
  });
}

async function main() {
  const owner = await user("owner", "FX live owner");

  const shop = await company(owner.id, "shop", `${TAG} лавка`, "grocery", "retail");
  const studio = await company(owner.id, "studio", `${TAG} студия`, "wellness", "education");

  const point = await prisma.companyPoint.create({
    data: {
      companyId: shop.id,
      name: `${TAG} точка`,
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
  const shelf = await prisma.warehouse.create({
    data: { companyId: shop.id, kind: "SHELF", name: `${TAG} полка`, pointId: point.id },
    select: { id: true },
  });

  // Чужой опубликованный паспорт: путь «я продаю чужое».
  const foreign = await prisma.product.create({
    data: {
      slug: `${TAG}-jam`,
      kind: "GOODS",
      name: `${TAG} варенье малиновое`,
      brand: `${TAG} farm`,
      category: "food",
      language: "ru",
      gtin: "4006381333931",
      description:
        "Малиновое варенье горячего розлива из ягоды одного хозяйства: сахара вдвое меньше " +
        "обычного, банка двести пятьдесят граммов, хранить в тёмном месте до года.",
      photos: [{ url: `/uploads/products/${TAG}/seed1.png` }],
      createdByCompanyId: studio.id,
      ownerCompanyId: studio.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
    select: { id: true, slug: true },
  });

  console.log(
    JSON.stringify(
      { password: PASSWORD, owner, shop: shop.id, studio: studio.id, point: point.id, shelf: shelf.id, foreign },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
