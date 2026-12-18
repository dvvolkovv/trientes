/** Посев живого прогона слайса HC (правила продажи). Убирает scripts/hc-live-clean.ts. */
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
    data: { username: "hclive_owner", name: "HC Владелец", preferredLocale: "ru" },
  });
  // Сотрудник со своей ролью **без** права на карточку: правила ему видны только
  // чтением — он не должен ни править, ни публиковать.
  const clerk = await prisma.user.create({
    data: { username: "hclive_clerk", name: "HC Кладовщик", preferredLocale: "ru" },
  });

  // Страна прогона — Португалия: живых предприятий в ней нет, значит профиль, который
  // заведёт прогон, не покажет минимума ни одному настоящему продавцу (приём HA).
  await prisma.countryProfile.upsert({
    where: { country: "PT" },
    create: { country: "PT", active: true, minReturnDays: 14, minWarrantyMonths: 24 },
    update: { active: true, minReturnDays: 14, minWarrantyMonths: 24 },
  });

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: "HC Live Lda",
      displayName: "hclive лавка",
      status: "APPROVED",
      countryCode: "PT",
      country: "PT",
      city: "Lisboa",
      activities: ["goods", "classes"],
      members: { create: [{ userId: owner.id, role: "OWNER" }] },
    },
  });

  const role = await prisma.companyTeamRole.create({
    data: {
      companyId: company.id,
      name: "HC кладовщик",
      permissions: { warehouses: "EDIT", products: "VIEW" } as never,
    },
  });
  await prisma.companyMember.create({
    data: { companyId: company.id, userId: clerk.id, role: "VIEWER", roleId: role.id },
  });

  const product = await prisma.product.create({
    data: {
      slug: `hclive-tea-${randomBytes(3).toString("hex")}`,
      name: "hclive чай",
      description: "Чай для живого прогона слайса HC.",
      category: "food",
      kind: "GOODS",
      language: "ru",
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      publishedAt: new Date(),
      photos: [{ url: "/uploads/products/hclive/x.jpg" }],
    },
  });

  const offer = await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: product.id,
      price: 9.5,
      currency: "EUR",
      unit: "pcs",
      sellCountries: ["PT"],
    },
  });

  const point = await prisma.companyPoint.create({
    data: {
      companyId: company.id,
      name: "hclive точка",
      type: "SHOP",
      status: "APPROVED",
      lat: 38.7223,
      lon: -9.1393,
      city: "Lisboa",
      countryCode: "PT",
      timezone: "Europe/Lisbon",
    },
  });
  const shelf = await prisma.warehouse.create({
    data: { companyId: company.id, name: "hclive полка", kind: "SHELF", pointId: point.id, countryCode: "PT" },
  });
  await prisma.stockMovement.create({
    data: {
      companyId: company.id,
      kind: "RECEIPT",
      status: "DONE",
      productId: product.id,
      toWarehouseId: shelf.id,
      qty: 10,
    },
  });
  await prisma.stockBalance.create({
    data: { warehouseId: shelf.id, productId: product.id, qty: 10, lotKey: "", expiresAt: new Date("2999-01-01") },
  });

  console.log(
    JSON.stringify(
      {
        ownerSession: await session(owner.id),
        clerkSession: await session(clerk.id),
        company: company.id,
        product: product.id,
        slug: product.slug,
        offer: offer.id,
        shelf: shelf.id,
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
