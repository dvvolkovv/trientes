/**
 * Посев живого прогона слайса FE (блок «Происхождение»: сырьё и цепочка поставки).
 *
 * Своё временное предприятие, опубликованный паспорт **без** происхождения (его заводит
 * сам прогон через форму) и второй паспорт с заполненным происхождением — чтобы
 * проверить показ покупателю и ответ API, не трогая живые паспорта.
 *
 *   npx tsx scripts/fe-live-seed.ts
 *   npx tsx scripts/fe-live-clean.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";

const TAG = "felive";

async function main() {
  const owner = await prisma.user.create({
    data: {
      username: `${TAG}_owner`,
      name: "FE live owner",
      email: `${TAG}-owner@example.test`,
      passwordHash: await hashPassword("fe-live-pass-1"),
      role: "USER",
      preferredLocale: "ru",
    },
  });

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} GmbH`,
      displayName: `${TAG} мастерская`,
      countryCode: "AT",
      city: "Wien",
      status: "APPROVED",
      acceptsCrypto: true,
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });

  // Кадр посева — наш файл в корне выдачи: без него паспорт не берёт L1.
  const root = process.env.PRODUCT_MEDIA_ROOT ?? "/var/www/trientes-uploads/products";
  const dir = join(root, company.id);
  mkdirSync(dir, { recursive: true });
  const photo = `/uploads/products/${company.id}/felive.png`;
  writeFileSync(
    join(dir, "felive.png"),
    Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6300010000050001" +
      "0d0a2db40000000049454e44ae426082", "hex"),
  );

  // Паспорт без происхождения: его заполняет сам прогон формой кабинета.
  const blank = await prisma.product.create({
    data: {
      slug: `${TAG}-chair`,
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      name: `${TAG} стул дубовый`,
      kind: "GOODS",
      category: "home",
      language: "ru",
      description: "Дубовый стул ручной работы — паспорт для живого прогона слайса FE, происхождение ещё не заполнено.",
      brand: "FE Live",
      photos: [{ url: photo }],
      publishedAt: new Date(),
      publishConsentVersion: "wpp-1",
      attributes: [{ key: "weight", value: "4500", unit: "g" }],
    },
  });

  // Паспорт с заполненным происхождением: показ покупателю и ответ API.
  const filled = await prisma.product.create({
    data: {
      slug: `${TAG}-shirt`,
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      name: `${TAG} рубашка лён`,
      kind: "GOODS",
      category: "clothing",
      language: "ru",
      description: "Льняная рубашка — паспорт живого прогона слайса FE с заполненным происхождением.",
      brand: "FE Live",
      manufacturerName: "Leinen Werk GmbH",
      originCountry: "PT",
      photos: [{ url: photo }],
      publishedAt: new Date(),
      publishConsentVersion: "wpp-1",
      ingredients: "Лён 100%",
      materials: [
        { material: "Лён", country: "FR", supplier: "Lin Normandie SAS" },
        { material: "Пуговицы из рога", country: "IT", note: "Отходы мясного производства" },
      ],
      supplyChain: [
        { stage: "raw", country: "FR", company: "Lin Normandie SAS" },
        { stage: "production", country: "PT", company: "Leinen Werk GmbH", note: "Крой и шитьё" },
        { stage: "qc", country: "AT" },
        { stage: "transport", country: "AT", company: "Post AG" },
      ],
    },
  });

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
  for (const p of [blank, filled]) {
    await prisma.productOffer.create({
      data: { companyId: company.id, productId: p.id, price: 49, currency: "EUR", unit: "pcs", sellCountries: ["AT"] },
    });
    await prisma.stockBalance.create({
      data: {
        warehouseId: shelf.id,
        productId: p.id,
        qty: 5,
        lotKey: "",
        expiresAt: new Date("9999-12-31T00:00:00.000Z"),
      },
    });
  }

  const session = await prisma.session.create({
    data: {
      sessionToken: `${TAG}-owner-session`,
      userId: owner.id,
      expires: new Date(Date.now() + 86_400_000),
      createdAt: new Date(),
    },
  });

  console.log(
    JSON.stringify(
      {
        ownerId: owner.id,
        companyId: company.id,
        blank: { id: blank.id, slug: blank.slug },
        filled: { id: filled.id, slug: filled.slug },
        ownerSession: session.sessionToken,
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
