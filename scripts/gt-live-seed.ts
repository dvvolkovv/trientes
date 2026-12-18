/** Посев живого прогона слайса GT (мастер запуска). Убирает scripts/gt-live-clean.ts. */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

async function session(userId: string) {
  const token = randomBytes(24).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 7 * 864e5) },
  });
  return token;
}

async function main() {
  const owner = await prisma.user.create({
    data: { username: "gtlive_owner", name: "GT Владелец", preferredLocale: "ru" },
  });
  const worker = await prisma.user.create({
    data: { username: "gtlive_worker", name: "GT Сотрудник", preferredLocale: "ru" },
  });

  // Свежее предприятие: ничего, кроме имени и заявки на модерации.
  const fresh = await prisma.company.create({
    data: {
      ownerUserId: owner.id, legalName: "GT Fresh s.r.o.", displayName: "gtlive новое",
      status: "PENDING", countryCode: "CZ",
      members: { create: [{ userId: owner.id, role: "OWNER" }] },
    },
  });

  // Готовая лавка: торговля, всё заполнено, оплата не подключена, KYB одобрен.
  const shop = await prisma.company.create({
    data: {
      ownerUserId: owner.id, legalName: "GT Shop s.r.o.", displayName: "gtlive лавка",
      status: "APPROVED", countryCode: "CZ", city: "Praha", activities: ["goods"],
      description: "Чай и кофе на развес", logoUrl: "/uploads/products/x.png",
      kybStatus: "APPROVED", cashbackBasePercent: "3",
      members: { create: [{ userId: owner.id, role: "OWNER" }] },
      teamRoles: {
        create: [{ name: "GT роль", permissions: { card: "EDIT", products: "EDIT", warehouses: "EDIT", pricing: "EDIT" } }],
      },
    },
  });
  const point = await prisma.companyPoint.create({
    data: {
      companyId: shop.id, type: "SHOP", status: "APPROVED", name: "gtlive точка",
      countryCode: "CZ", city: "Praha", address: "Náměstí 1",
      lat: 50.087, lon: 14.42,
    },
  });
  const product = await prisma.product.create({
    data: {
      slug: `gtlive-tea-${randomBytes(3).toString("hex")}`, name: "gtlive чай", kind: "GOODS",
      category: "food", language: "ru", createdByCompanyId: shop.id,
      description: "Чай на развес, сто грамм",
      publishedAt: new Date(), publishConsentVersion: "wpp-1",
      photos: [{ url: "/uploads/products/x.png" }],
    },
  });
  await prisma.productOffer.create({
    data: { companyId: shop.id, productId: product.id, price: "9.50", currency: "EUR", unit: "pcs", status: "ACTIVE" },
  });
  // Полка заведена, а товара на ней нет: шаг «Позиции» обязан назвать недостающий остаток.
  await prisma.warehouse.create({
    data: { companyId: shop.id, kind: "SHELF", name: "gtlive полка", pointId: point.id },
  });

  // Студия: занятия. Паспорт с ценой есть, а занятий в расписании нет.
  const studio = await prisma.company.create({
    data: {
      ownerUserId: owner.id, legalName: "GT Studio s.r.o.", displayName: "gtlive студия",
      status: "APPROVED", countryCode: "CZ", city: "Praha", activities: ["classes"],
      description: "Хатха-йога", logoUrl: "/uploads/products/x.png",
      members: { create: [{ userId: owner.id, role: "OWNER" }] },
    },
  });
  await prisma.companyPoint.create({
    data: {
      companyId: studio.id, type: "SALES_OFFICE", status: "APPROVED", name: "gtlive зал",
      countryCode: "CZ", city: "Praha", address: "Dlouhá 2",
      lat: 50.09, lon: 14.42,
    },
  });
  const classProduct = await prisma.product.create({
    data: {
      slug: `gtlive-yoga-${randomBytes(3).toString("hex")}`, name: "gtlive хатха", kind: "CLASS",
      category: "services", language: "ru", createdByCompanyId: studio.id,
      description: "Занятие хатха-йогой для начинающих",
      publishedAt: new Date(), publishConsentVersion: "wpp-1",
      photos: [{ url: "/uploads/products/x.png" }],
    },
  });
  await prisma.productOffer.create({
    data: { companyId: studio.id, productId: classProduct.id, price: "18", currency: "EUR", unit: "place", status: "ACTIVE" },
  });

  const role = await prisma.companyTeamRole.findFirst({ where: { companyId: shop.id } });
  await prisma.companyMember.create({
    data: { companyId: shop.id, userId: worker.id, role: "EDITOR", roleId: role?.id ?? null },
  });

  console.log(JSON.stringify({
    ownerSession: await session(owner.id),
    workerSession: await session(worker.id),
    fresh: fresh.id, shop: shop.id, studio: studio.id,
    product: product.id, classProduct: classProduct.id,
  }, null, 2));
  await prisma.$disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });
