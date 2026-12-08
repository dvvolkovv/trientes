/**
 * Посев живого прогона слайса ES (политики паспорта, ТЗ WPP 19.2–19.3): владелец,
 * сотрудник с правом на цену (он не должен править политику и обязан упираться в её
 * предел), предприятие, полка и один опубликованный паспорт с живым предложением —
 * чтобы проверить правило «прежнее число остаётся, пока его не меняют».
 *
 * Уборка — `scripts/es-live-clean.ts`. Живые записи не трогаем: прогон идёт на своём.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

const TAG = "eslive";

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5) },
  });
  return token;
}

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "ES владелец", preferredLocale: "ru", role: "USER" },
  });
  const pricer = await prisma.user.create({
    data: { username: `${TAG}_pricer`, name: "ES маркетолог", preferredLocale: "ru", role: "USER" },
  });

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} shop s.r.o.`,
      displayName: `${TAG} лавка`,
      country: "CZ",
      countryCode: "CZ",
      city: "Praha",
      status: "APPROVED",
      timezone: "Europe/Prague",
      taxRegime: "VAT",
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });

  // Маркетолог: цена и товары, но не владелец — политику он править не вправе, а её
  // предел обязан его держать.
  const role = await prisma.companyTeamRole.create({
    data: {
      companyId: company.id,
      name: "Маркетолог",
      permissions: { pricing: "EDIT", products: "EDIT" } as never,
    },
  });
  await prisma.companyMember.create({
    data: { companyId: company.id, userId: pricer.id, role: "EDITOR", roleId: role.id },
  });

  const point = await prisma.companyPoint.create({
    data: {
      companyId: company.id,
      name: `${TAG} лавка`,
      type: "SHOP",
      status: "APPROVED",
      lat: 50.087,
      lon: 14.421,
      city: "Praha",
      countryCode: "CZ",
      address: "Praha, Staré Město",
      timezone: "Europe/Prague",
    },
  });
  const shelf = await prisma.warehouse.create({
    data: { companyId: company.id, name: `${TAG} полка`, kind: "SHELF", pointId: point.id },
  });

  const tea = await prisma.product.create({
    data: {
      slug: `${TAG}-tea`,
      name: `${TAG} чай`,
      kind: "GOODS",
      category: "food",
      language: "ru",
      description:
        "Товар набран ради живого прогона политик паспорта и будет убран вместе с записью владельца.",
      photos: [{ url: `/uploads/products/${company.id}/${TAG}.jpg` }] as never,
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
  });

  // Живое предложение со ставкой 30 % — заведено **до** появления предела: по правилу
  // «действующие сохраняются» продавец обязан остаться способным поправить цену.
  const offer = await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: tea.id,
      price: "10",
      currency: "EUR",
      unit: "pcs",
      cashbackPercent: "30",
      status: "ACTIVE",
    },
  });
  await prisma.stockBalance.create({ data: { warehouseId: shelf.id, productId: tea.id, qty: "20" } });
  await prisma.stockMovement.create({
    data: {
      companyId: company.id,
      productId: tea.id,
      kind: "RECEIPT",
      status: "DONE",
      qty: "20",
      toWarehouseId: shelf.id,
      createdById: owner.id,
    },
  });

  console.log(
    JSON.stringify(
      {
        owner: { id: owner.id, session: await session(owner.id), companyId: company.id },
        pricer: { id: pricer.id, session: await session(pricer.id) },
        tea: { id: tea.id, slug: tea.slug, offerId: offer.id },
        shelf: { id: shelf.id },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
