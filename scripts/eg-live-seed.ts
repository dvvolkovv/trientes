/**
 * Посев живого прогона слайса EG (страны продаж, экспортный контроль, санкционный
 * фильтр): производитель с опубликованным паспортом в режиме «по заявке», продавец в
 * другой стране и продавец, которого мы потом переселим в страну под эмбарго.
 *
 * Уборка — `scripts/eg-live-clean.ts`. Живые записи не трогаем: прогон идёт на своём.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

const TAG = "eglive";

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5) },
  });
  return token;
}

async function company(ownerUserId: string, suffix: string, display: string, country: string, city: string) {
  return prisma.company.create({
    data: {
      ownerUserId,
      legalName: `${TAG} ${suffix} s.r.o.`,
      displayName: display,
      country,
      countryCode: country,
      city,
      status: "APPROVED",
      timezone: country === "AT" ? "Europe/Vienna" : "Europe/Prague",
      members: { create: { userId: ownerUserId, role: "OWNER" } },
    },
  });
}

async function main() {
  const maker = await prisma.user.create({
    data: { username: `${TAG}_maker`, name: "EG производитель", preferredLocale: "ru", role: "USER" },
  });
  const seller = await prisma.user.create({
    data: { username: `${TAG}_seller`, name: "EG продавец", preferredLocale: "ru", role: "USER" },
  });

  const makerCo = await company(maker.id, "brand", `${TAG} производитель`, "AT", "Wien");
  const sellerCo = await company(seller.id, "shop", `${TAG} лавка`, "CZ", "Praha");

  const owned = await prisma.product.create({
    data: {
      slug: `${TAG}-sensor`,
      name: `${TAG} датчик`,
      kind: "GOODS",
      category: "electronics",
      language: "ru",
      brand: "EG Brand",
      description:
        "Датчик промышленный. Этот текст набран ради живого прогона экспортного контроля и будет убран вместе с записью.",
      photos: [{ url: `/uploads/products/${makerCo.id}/eglivesensor.jpg` }] as never,
      createdByCompanyId: makerCo.id,
      ownerCompanyId: makerCo.id,
      publishedAt: new Date(),
      publishedById: maker.id,
      publishConsentVersion: "wpp-1",
      // Режим «по заявке»: иначе страна решается только экспортным блоком, а нам нужны
      // оба пути — запрет производителя и решение по заявке.
      sellerAccess: "ON_REQUEST",
    },
  });

  console.log(
    JSON.stringify(
      {
        makerCompanyId: makerCo.id,
        sellerCompanyId: sellerCo.id,
        productId: owned.id,
        slug: owned.slug,
        maker: { username: maker.username, token: await session(maker.id) },
        seller: { username: seller.username, token: await session(seller.id) },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
