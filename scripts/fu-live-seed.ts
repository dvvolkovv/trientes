/**
 * Посев живого прогона слайса FU («Купить» у позиции).
 *
 * Своё временное предприятие с **живой ссылкой оплаты** (номер выдуманный — служба
 * ответит на него `404`, и это ровно та ветка, которую можно проверить живьём, пока
 * dex-03 не дал пробную ссылку пилота), опубликованный паспорт и три предложения:
 *   • в EUR — единица ссылки совпадает, кнопка «Купить» должна быть;
 *   • в CZK — такой валюты служба не выписывает, кнопки быть не должно;
 *   • договорная цена — платить нечего, пока она не согласована (слайс ER).
 * Плюс второе предприятие **без** ссылки: у его предложения кнопки тоже нет.
 *
 * Живых ссылок оплаты в проде ноль, живые предприятия не трогаем.
 *
 *   npx tsx scripts/fu-live-seed.ts
 *   npx tsx scripts/fu-live-clean.ts
 */
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";

const TAG = "fulive";
/** Номер той же формы, что у службы: 11 знаков после приставки. */
const LINK_ID = "pl_FuLiveTest";

async function main() {
  const owner = await prisma.user.create({
    data: {
      username: `${TAG}_owner`,
      name: "FU live owner",
      email: `${TAG}-owner@example.test`,
      passwordHash: await hashPassword("fu-live-pass-1"),
      role: "USER",
      preferredLocale: "ru",
    },
  });

  const buyer = await prisma.user.create({
    data: {
      username: `${TAG}_buyer`,
      name: "Анна Покупатель",
      email: `${TAG}-buyer@example.test`,
      passwordHash: await hashPassword("fu-live-pass-2"),
      role: "USER",
      preferredLocale: "ru",
    },
  });

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} GmbH`,
      displayName: `${TAG} лавка`,
      countryCode: "AT",
      city: "Wien",
      status: "APPROVED",
      acceptsCrypto: true,
      taxRegime: "VAT",
      taxNumber: "ATU00000000",
      members: { create: { userId: owner.id, role: "OWNER" } },
      payLink: {
        create: {
          linkId: LINK_ID,
          merchantId: "m_fuLiveTest",
          merchantName: `${TAG} лавка`,
          title: `${TAG} оплата`,
          unit: "usd",
          checkedAt: new Date(),
          installedById: owner.id,
        },
      },
    },
  });

  const noLink = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} без ссылки GmbH`,
      displayName: `${TAG} без приёма`,
      countryCode: "AT",
      city: "Graz",
      status: "APPROVED",
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });

  const product = await prisma.product.create({
    data: {
      slug: `${TAG}-tea`,
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      name: `${TAG} чай зелёный`,
      kind: "GOODS",
      category: "food",
      language: "ru",
      description: "Зелёный чай для живого прогона слайса FU: оплата позиции счётом службы.",
      photos: [{ url: "/uploads/products/seed/fu.jpg" }],
      publishedAt: new Date(),
      publishConsentVersion: "wpp-1",
    },
  });

  const usd = await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: product.id,
      price: "12.50",
      currency: "USD",
      unit: "pcs",
      status: "ACTIVE",
      taxPercent: "20",
    },
  });

  const czk = await prisma.product.create({
    data: {
      slug: `${TAG}-cup`,
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      name: `${TAG} кружка`,
      kind: "GOODS",
      category: "home",
      language: "ru",
      description: "Кружка для живого прогона FU: цена в кроне, которой служба не выписывает.",
      photos: [{ url: "/uploads/products/seed/fu2.jpg" }],
      publishedAt: new Date(),
      publishConsentVersion: "wpp-1",
    },
  });
  await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: czk.id,
      price: "199",
      currency: "CZK",
      unit: "pcs",
      status: "ACTIVE",
    },
  });

  const negotiable = await prisma.product.create({
    data: {
      slug: `${TAG}-lot`,
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      name: `${TAG} партия чая`,
      kind: "GOODS",
      category: "food",
      language: "ru",
      description: "Партия для живого прогона FU: цена договорная, платить нечего до согласования.",
      photos: [{ url: "/uploads/products/seed/fu3.jpg" }],
      publishedAt: new Date(),
      publishConsentVersion: "wpp-1",
    },
  });
  await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: negotiable.id,
      price: "100",
      currency: "USD",
      unit: "pcs",
      status: "ACTIVE",
      priceMode: "NEGOTIABLE",
    },
  });

  await prisma.productOffer.create({
    data: {
      companyId: noLink.id,
      productId: product.id,
      price: "13.00",
      currency: "USD",
      unit: "pcs",
      status: "ACTIVE",
    },
  });

  console.log("владелец:", owner.username, "· покупатель:", buyer.username);
  console.log("предприятие с ссылкой:", company.id, "· ссылка:", LINK_ID);
  console.log("предприятие без ссылки:", noLink.id);
  console.log("паспорт (USD):", `/ru/product/${product.slug}`, "предложение:", usd.id);
  console.log("паспорт (CZK):", `/ru/product/${czk.slug}`);
  console.log("паспорт (договорная):", `/ru/product/${negotiable.slug}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
