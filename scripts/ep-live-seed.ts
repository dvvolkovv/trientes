/**
 * Посев живого прогона слайса EP (страновые профили и соответствие, ТЗ WPP 17).
 *
 * Своё: владелец платформы (с показанным вторым фактором в сеансе — иначе админка уводит
 * на его заведение, BA), продавец с залистованным предприятием в Австрии, опубликованный
 * паспорт **без** HS-кода и сертификата, предложение со странами AT и DE. Живые записи
 * прода не трогаем.
 *
 * Уборка — `scripts/ep-live-clean.ts`.
 */
import { prisma } from "../src/lib/prisma";
import { Prisma } from "@prisma/client";
import { randomBytes } from "node:crypto";

const TAG = "eplive";
const dec = (v: number) => new Prisma.Decimal(v);

async function session(userId: string, mfa: boolean) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: {
      sessionToken: token,
      userId,
      expires: new Date(Date.now() + 864e5),
      createdAt: new Date(),
      mfaAt: mfa ? new Date() : null,
    },
  });
  return token;
}

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "EP владелец", role: "OWNER", preferredLocale: "ru" },
  });
  const seller = await prisma.user.create({
    data: { username: `${TAG}_seller`, name: "EP продавец", preferredLocale: "ru" },
  });

  const company = await prisma.company.create({
    data: {
      ownerUserId: seller.id,
      displayName: "EP live лавка",
      legalName: "EP live GmbH",
      country: "AT",
      countryCode: "AT",
      city: "Wien",
      status: "APPROVED",
      taxRegime: "VAT",
      taxNumber: "ATU00000000",
      // Возврат предприятия 14 дней: законный минимум Германии в прогоне поставим 30,
      // чтобы «ниже минимума» было видно живьём.
      returnDays: 14,
      members: { create: { userId: seller.id, role: "OWNER" } },
    },
  });

  const product = await prisma.product.create({
    data: {
      slug: `${TAG}-kettle`,
      gtin: "4006381333931",
      name: "EP live чайник",
      brand: "EP live",
      category: "electronics",
      language: "ru",
      description:
        "Паспорт живого прогона EP: у него нет ни HS-кода, ни страны происхождения, ни знака CE — ровно то, о чём должен сказать блок соответствия по странам.",
      photos: [{ url: `/uploads/products/${company.id}/eplive1.jpg`, label: "кадр прогона" }],
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      publishedAt: new Date(),
      publishedById: seller.id,
      publishConsentVersion: "wpp-1",
      warrantyMonths: 12,
      warrantyTerms: "Гарантия производителя 12 месяцев.",
    },
  });

  await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: product.id,
      price: dec(49),
      currency: "EUR",
      unit: "pcs",
      taxPercent: dec(20),
      sellCountries: ["AT", "DE"],
      returnDays: 14,
    },
  });

  const ownerToken = await session(owner.id, true);
  const sellerToken = await session(seller.id, false);

  console.log(
    JSON.stringify(
      {
        ownerToken,
        sellerToken,
        companyId: company.id,
        productId: product.id,
        productSlug: product.slug,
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
