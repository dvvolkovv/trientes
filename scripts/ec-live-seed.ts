/**
 * Посев живого прогона слайса EC (видеокурс): предприятие, курс с тремя уроками,
 * покупатель с чеком и сосед, который попробует продать чужой курс.
 *
 * Уборка — `scripts/ec-live-clean.ts`. Живые записи не трогаем: прогон идёт на своём.
 */
import { prisma } from "../src/lib/prisma";
import { Prisma } from "@prisma/client";
import { randomBytes } from "node:crypto";

const TAG = "eclive";

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5) },
  });
  return token;
}

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "EC owner", preferredLocale: "ru", role: "USER" },
  });
  const buyer = await prisma.user.create({
    data: { username: `${TAG}_buyer`, name: "Анна Покупатель", preferredLocale: "ru", role: "USER" },
  });
  const neighbour = await prisma.user.create({
    data: { username: `${TAG}_neigh`, name: "EC neighbour", preferredLocale: "ru", role: "USER" },
  });

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} studio s.r.o.`,
      displayName: `${TAG} студия`,
      country: "CZ",
      city: "Praha",
      status: "APPROVED",
      timezone: "Europe/Prague",
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });
  const other = await prisma.company.create({
    data: {
      ownerUserId: neighbour.id,
      legalName: `${TAG} neighbour s.r.o.`,
      displayName: `${TAG} сосед`,
      country: "CZ",
      city: "Brno",
      status: "APPROVED",
      timezone: "Europe/Prague",
      members: { create: { userId: neighbour.id, role: "OWNER" } },
    },
  });

  const course = await prisma.product.create({
    data: {
      slug: `${TAG}-course`,
      name: `${TAG} видеокурс хатха-йоги`,
      kind: "DIGITAL",
      category: "services",
      language: "ru",
      description:
        "Видеокурс хатха-йоги для начинающих: дыхание, базовые позы, короткие практики на каждый день. Смотреть можно в любое время.",
      photos: ["/uploads/products/placeholder.png"] as unknown as Prisma.InputJsonValue,
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
  });

  await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: course.id,
      price: new Prisma.Decimal(49),
      currency: "EUR",
      unit: "license",
      courseAccessDays: 30,
      courseDeviceLimit: 2,
    },
  });

  const lessons = [
    { position: 1, title: "Урок 1. Дыхание", durationMin: 12, freePreview: true },
    { position: 2, title: "Урок 2. Базовые позы", durationMin: 28, freePreview: false },
    { position: 3, title: "Урок 3. Практика на 20 минут", durationMin: 20, freePreview: false },
  ];
  for (const l of lessons) {
    await prisma.courseLesson.create({ data: { productId: course.id, ...l } });
  }

  // Чек на курс: продажа со слов кассира — единственное, чем «покупка» бывает без
  // эквайринга (решения CK, DJ). Доступ открывает привязка чека покупателем.
  const sale = await prisma.sale.create({
    data: {
      companyId: company.id,
      number: 1,
      currency: "EUR",
      listTotal: new Prisma.Decimal(49),
      total: new Prisma.Decimal(49),
      cashbackTotal: new Prisma.Decimal(0),
      payment: "CARD",
      createdById: owner.id,
      lines: {
        create: [
          {
            productId: course.id,
            name: course.name,
            unit: "license",
            qty: new Prisma.Decimal(1),
            listPrice: new Prisma.Decimal(49),
            price: new Prisma.Decimal(49),
            cashbackAmount: new Prisma.Decimal(0),
          },
        ],
      },
    },
    select: { id: true },
  });

  console.log(
    JSON.stringify(
      {
        saleId: sale.id,
        ownerToken: await session(owner.id),
        buyerToken: await session(buyer.id),
        neighbourToken: await session(neighbour.id),
        ownerId: owner.id,
        ownerUsername: owner.username,
        buyerId: buyer.id,
        buyerUsername: buyer.username,
        neighbourId: neighbour.id,
        companyId: company.id,
        otherCompanyId: other.id,
        productId: course.id,
        slug: course.slug,
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
