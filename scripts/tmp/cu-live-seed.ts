/**
 * Посев живого прогона слайса CU (три экрана предприятия, поделиться, календарь,
 * поле точек, монеты от эквайринга).
 *
 * Своё временное предприятие, а не живое: трогать Sangita и ALTA ради снимков
 * нельзя. Всё убирается `cu-live-clean.ts`.
 */
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../../src/lib/password";

const prisma = new PrismaClient();

const WEEK = {
  mon: { kind: "open", spans: [["08:00", "21:00"]] },
  tue: { kind: "open", spans: [["08:00", "21:00"]] },
  wed: { kind: "open", spans: [["08:00", "12:00"], ["14:00", "21:00"]] },
  thu: { kind: "allday" },
  fri: { kind: "open", spans: [["08:00", "21:00"]] },
  sat: { kind: "open", spans: [["10:00", "14:00"]] },
  sun: { kind: "closed" },
};

async function main() {
  const suffix = randomBytes(3).toString("hex");
  const owner = await prisma.user.create({
    data: {
      username: `culive_owner_${suffix}`,
      name: "CU live owner",
      email: `culive_owner_${suffix}@example.org`,
      emailVerified: new Date(),
      preferredLocale: "ru",
      passwordHash: await hashPassword("cu-live-password"),
    },
  });

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `CU live GesbR ${suffix}`,
      displayName: "CU live студия",
      status: "APPROVED",
      kybStatus: "APPROVED",
      country: "Austria",
      countryCode: "AT",
      city: "Wien",
      street: "Fleischmarkt",
      houseNumber: "16",
      postalCode: "1010",
      address: "Fleischmarkt 16, 1010 Wien, Austria",
      phone: "+43 676 1111 222",
      email: `shop_${suffix}@example.org`,
      website: "https://example.org",
      registrationNumber: "ATU00000000",
      taxNumber: "09 000/0000",
      description: "Временное предприятие живого прогона трёх экранов.",
      category: "wellness",
      hours: WEEK,
      timezone: "Europe/Vienna",
      paymentMethods: ["cash", "card"],
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });

  // Две точки в разных городах — поле сети должно показать два шарика с подписями.
  const wien = await prisma.companyPoint.create({
    data: {
      companyId: company.id,
      type: "SALES_OFFICE",
      name: "CU live студия — Вена",
      address: "Fleischmarkt 16, 1010 Wien",
      city: "Wien",
      countryCode: "AT",
      lat: 48.2105932,
      lon: 16.3768773,
      status: "APPROVED",
      timezone: "Europe/Vienna",
      category: "wellness",
    },
  });
  await prisma.companyPoint.create({
    data: {
      companyId: company.id,
      type: "SHOP",
      name: "CU live студия — Лиссабон",
      address: "Rua Garrett 12, Lisboa",
      city: "Lisboa",
      countryCode: "PT",
      lat: 38.7108,
      lon: -9.1409,
      status: "APPROVED",
      timezone: "Europe/Lisbon",
      category: "shop",
      hours: { mon: { kind: "open", spans: [["11:00", "19:00"]] } },
    },
  });

  // Приём платежей подключён: монеты карточки должна назвать служба оплаты.
  await prisma.companyPayLink.create({
    data: {
      companyId: company.id,
      linkId: `pl_${randomBytes(6).toString("base64url").slice(0, 11)}`,
      merchantId: `m_${randomBytes(6).toString("hex").slice(0, 11)}`,
      merchantName: "CU live студия",
      unit: "usd",
      installedById: owner.id,
      checkedAt: new Date(),
    },
  });

  // Заявленные монеты: на карточке их быть **не должно** — список отдаёт эквайринг.
  const sol = await prisma.coin.findFirst({ where: { symbol: { equals: "SOL", mode: "insensitive" } }, select: { id: true } });
  const xmr = await prisma.coin.findFirst({ where: { symbol: { equals: "XMR", mode: "insensitive" } }, select: { id: true } });
  await prisma.company.update({
    where: { id: company.id },
    data: { acceptedCoinIds: [sol?.id, xmr?.id].filter((v): v is string => !!v) },
  });

  // Товар с предложением: витрина должна его показать.
  const product = await prisma.product.create({
    data: {
      slug: `culive-class-${suffix}`,
      name: "CU live пробное занятие",
      language: "ru",
      category: "service",
      description: "Временный товар живого прогона.",
    },
  });
  await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: product.id,
      price: 20,
      currency: "EUR",
      unit: "service",
      cashbackPercent: 3,
    },
  });

  const session = randomBytes(24).toString("hex");
  await prisma.session.create({
    data: { sessionToken: session, userId: owner.id, expires: new Date(Date.now() + 3600_000) },
  });

  console.log(JSON.stringify({ companyId: company.id, ownerId: owner.id, pointId: wien.id, productSlug: product.slug, session }, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
