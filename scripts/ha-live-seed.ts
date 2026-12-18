/** Посев живого прогона слайса HA (налоговый профиль страны). Убирает scripts/ha-live-clean.ts. */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

async function session(userId: string, mfa = false) {
  const token = randomBytes(24).toString("hex");
  await prisma.session.create({
    data: {
      sessionToken: token,
      userId,
      expires: new Date(Date.now() + 7 * 864e5),
      // Экраны админки спрашивают второй фактор (BA): без штампа прогон упрётся в его
      // заведение, а проверяем мы не вход.
      ...(mfa ? { mfaAt: new Date() } : {}),
    },
  });
  return token;
}

async function main() {
  const platformOwner = await prisma.user.create({
    data: { username: "halive_owner", name: "HA Владелец платформы", role: "OWNER", preferredLocale: "ru" },
  });
  const seller = await prisma.user.create({
    data: { username: "halive_seller", name: "HA Продавец", preferredLocale: "ru" },
  });

  // Страна прогона — Португалия: живых предприятий в ней нет, значит профиль, заведённый
  // прогоном, не покажет подсказок ни одному настоящему продавцу.
  const company = await prisma.company.create({
    data: {
      ownerUserId: seller.id,
      legalName: "HA Live Lda",
      displayName: "halive лавка",
      status: "APPROVED",
      countryCode: "PT",
      city: "Lisboa",
      taxNumber: "PT000000000",
      taxRegime: "VAT",
      activities: ["goods", "food"],
      members: { create: [{ userId: seller.id, role: "OWNER" }] },
    },
  });

  const product = await prisma.product.create({
    data: {
      slug: `halive-tea-${randomBytes(3).toString("hex")}`,
      name: "halive чай",
      description: "Чай для живого прогона слайса HA.",
      category: "food",
      kind: "GOODS",
      language: "ru",
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      publishedAt: new Date(),
      photos: [{ url: "/uploads/products/halive/x.jpg" }],
    },
  });

  await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: product.id,
      price: 9.5,
      currency: "EUR",
      unit: "pcs",
      // Ставка, которой нет в наборе страны: прогон проверит пометку «требует проверки».
      taxPercent: 7,
      sellCountries: ["PT", "ES"],
    },
  });

  // Фактор заведён и подтверждён: иначе экран админки уводит на его заведение (BA), а
  // проверяем мы не вход. Ключ тут не нужен — код никто не набирает, штамп в сеансе есть.
  await prisma.staffMfa.create({
    data: { userId: platformOwner.id, secretEnc: "live-run:not-a-real-key", confirmedAt: new Date() },
  });

  console.log(
    JSON.stringify(
      {
        ownerSession: await session(platformOwner.id, true),
        sellerSession: await session(seller.id),
        company: company.id,
        product: product.id,
        slug: product.slug,
      },
      null,
      2,
    ),
  );
  await prisma.$disconnect();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
