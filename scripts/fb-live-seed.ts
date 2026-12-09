/**
 * Посев живого прогона слайса FB (единицы по стране покупателя и размерная сетка).
 *
 * Своё временное предприятие, паспорт одежды с сеткой и мерками, паспорт занятия (у него
 * сетки не бывает) и два страновых профиля — `US` с имперской системой и `CZ` с
 * метрической. Живые предприятия не трогаем: менять чужой паспорт ради проверки нельзя.
 *
 *   npx tsx scripts/fb-live-seed.ts
 *   npx tsx scripts/fb-live-clean.ts
 */
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";

const TAG = "fblive";

async function main() {
  const owner = await prisma.user.create({
    data: {
      username: `${TAG}_owner`,
      name: "FB live owner",
      email: `${TAG}-owner@example.test`,
      passwordHash: await hashPassword("fb-live-pass-1"),
      role: "USER",
      preferredLocale: "ru",
    },
  });

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} GmbH`,
      displayName: `${TAG} одежда`,
      countryCode: "AT",
      city: "Wien",
      status: "APPROVED",
      acceptsCrypto: true,
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });

  const clothes = await prisma.product.create({
    data: {
      slug: `${TAG}-shirt`,
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      name: `${TAG} рубашка лён`,
      kind: "GOODS",
      category: "clothing",
      language: "ru",
      description: "Льняная рубашка прямого кроя, для живого прогона слайса FB.",
      brand: "FB Live",
      photos: [{ url: "/uploads/products/seed/fb.jpg" }],
      publishedAt: new Date(),
      publishConsentVersion: "wpp-1",
      // Величины — в метрике, как и велит ТЗ: пересчёт делает показ.
      attributes: [
        { key: "weight", value: "250", unit: "g" },
        { key: "size", value: "M" },
        { key: "material", value: "Лён 100%" },
      ],
      sizeChart: {
        measureLabel: "Обхват груди",
        rows: [
          { label: "S", us: "6", eu: "36", uk: "8", jp: "9", cn: "160", measureCm: 92 },
          { label: "M", us: "8", eu: "38", uk: "10", jp: "11", cn: "165", measureCm: 96 },
          { label: "L", us: "10", eu: "40", uk: "12", jp: "13", cn: "170", measureCm: 100 },
        ],
      },
    },
  });

  // Предложение: без него карточка не покажет ни цены, ни страны покупателя.
  const point = await prisma.companyPoint.create({
    data: {
      companyId: company.id,
      type: "SHOP",
      name: `${TAG} лавка`,
      city: "Wien",
      countryCode: "AT",
      lat: 48.2082,
      lon: 16.3738,
      status: "APPROVED",
    },
  });
  const shelf = await prisma.warehouse.create({
    data: { companyId: company.id, kind: "SHELF", name: `${TAG} полка`, pointId: point.id, countryCode: "AT" },
  });
  await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: clothes.id,
      price: 49,
      currency: "EUR",
      unit: "pcs",
      sellCountries: ["AT", "US", "CZ"],
    },
  });
  await prisma.stockBalance.create({
    data: { warehouseId: shelf.id, productId: clothes.id, qty: 5, lotKey: "", expiresAt: new Date("9999-12-31T00:00:00.000Z") },
  });

  // Занятие: у него размеров не бывает, и поля сетки в форме быть не должно.
  const klass = await prisma.product.create({
    data: {
      slug: `${TAG}-yoga`,
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      name: `${TAG} хатха-йога`,
      kind: "CLASS",
      category: "services",
      language: "ru",
      description: "Занятие для живого прогона: у занятия размерной сетки не бывает.",
      photos: [{ url: "/uploads/products/seed/fb.jpg" }],
      publishedAt: new Date(),
      publishConsentVersion: "wpp-1",
      attributes: [{ key: "duration", value: "60", unit: "min" }],
    },
  });

  // Профили стран: США читает имперскую систему, Чехия метрическую. У Бразилии профиля
  // нет вовсе — там пересчёта быть не должно (правило EP «профиль молчит»).
  for (const [country, unitSystem] of [
    ["US", "US"],
    ["GB", "UK"],
    ["CZ", "METRIC"],
  ] as const) {
    await prisma.countryProfile.upsert({
      where: { country },
      update: { unitSystem, active: true },
      create: { country, unitSystem, active: true, note: "Временный профиль живого прогона FB." },
    });
  }

  console.log(
    JSON.stringify(
      {
        ownerId: owner.id,
        companyId: company.id,
        clothesSlug: clothes.slug,
        classSlug: klass.slug,
        clothesId: clothes.id,
      },
      null,
      2,
    ),
  );
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
