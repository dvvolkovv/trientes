/**
 * Посев живого прогона слайса EF (разрешение производителя на продажу): предприятие
 * производителя с опубликованным паспортом, два продавца (будущий дилер и обычный) и
 * опубликованный бесхозный паспорт — у него режимом не управляет никто.
 *
 * Уборка — `scripts/ef-live-clean.ts`. Живые записи не трогаем: прогон идёт на своём.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

const TAG = "eflive";

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5) },
  });
  return token;
}

async function company(ownerUserId: string, suffix: string, display: string) {
  return prisma.company.create({
    data: {
      ownerUserId,
      legalName: `${TAG} ${suffix} s.r.o.`,
      displayName: display,
      country: "CZ",
      city: "Praha",
      status: "APPROVED",
      timezone: "Europe/Prague",
      members: { create: { userId: ownerUserId, role: "OWNER" } },
    },
  });
}

async function main() {
  const maker = await prisma.user.create({
    data: { username: `${TAG}_maker`, name: "EF производитель", preferredLocale: "ru", role: "USER" },
  });
  const dealer = await prisma.user.create({
    data: { username: `${TAG}_dealer`, name: "EF дилер", preferredLocale: "ru", role: "USER" },
  });
  const seller = await prisma.user.create({
    data: { username: `${TAG}_seller`, name: "EF продавец", preferredLocale: "ru", role: "USER" },
  });

  const makerCo = await company(maker.id, "brand", `${TAG} производитель`);
  const dealerCo = await company(dealer.id, "dealer", `${TAG} дилерский магазин`);
  const sellerCo = await company(seller.id, "shop", `${TAG} лавка`);

  const owned = await prisma.product.create({
    data: {
      slug: `${TAG}-tea`,
      name: `${TAG} чай зелёный`,
      kind: "GOODS",
      category: "food",
      language: "ru",
      brand: "EF Brand",
      description:
        "Зелёный чай крупнолистовой. Этот текст набран ради живого прогона разрешения производителя на продажу и будет убран вместе с записью.",
      photos: [{ url: `/uploads/products/${makerCo.id}/eflivetea.jpg` }] as never,
      createdByCompanyId: makerCo.id,
      ownerCompanyId: makerCo.id,
      publishedAt: new Date(),
      publishedById: maker.id,
      publishConsentVersion: "wpp-1",
    },
  });

  // Бесхозный опубликованный паспорт: режимом не управляет никто, и раздела доступа у
  // него нет вовсе — даже у того, кто его завёл.
  const orphan = await prisma.product.create({
    data: {
      slug: `${TAG}-cup`,
      name: `${TAG} кружка`,
      kind: "GOODS",
      category: "home",
      language: "ru",
      description:
        "Кружка керамическая. Паспорт без хозяина — ради проверки того, что режимом доступа у него не распоряжается никто.",
      photos: [{ url: `/uploads/products/${makerCo.id}/eflivecup.jpg` }] as never,
      createdByCompanyId: makerCo.id,
      publishedAt: new Date(),
      publishConsentVersion: "wpp-1",
    },
  });

  console.log(
    JSON.stringify(
      {
        makerCompanyId: makerCo.id,
        dealerCompanyId: dealerCo.id,
        sellerCompanyId: sellerCo.id,
        ownedProductId: owned.id,
        ownedSlug: owned.slug,
        orphanProductId: orphan.id,
        orphanSlug: orphan.slug,
        maker: { username: maker.username, token: await session(maker.id) },
        dealer: { username: dealer.username, token: await session(dealer.id) },
        seller: { username: seller.username, token: await session(seller.id) },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
