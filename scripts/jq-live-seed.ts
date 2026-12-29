import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { writeMovement } from "../src/lib/warehouse/movement-write";
// Живой прогон слайса JQ: владелец, кладовщик (наследие EDITOR — право вести склады),
// лавка со складом, товар с учётом партий и партия по 2 € за штуку.
async function main() {
  const mkUser = async (username: string) => {
    const u = await prisma.user.create({ data: { username, name: username, preferredLocale: "ru" } });
    const token = randomBytes(24).toString("hex");
    await prisma.session.create({ data: { sessionToken: token, userId: u.id, expires: new Date(Date.now() + 7 * 864e5) } });
    return { u, token };
  };
  const owner = await mkUser("jqlive_owner");
  const keeper = await mkUser("jqlive_keeper");
  const shop = await prisma.company.create({
    data: {
      ownerUserId: owner.u.id, legalName: "JQ Shop s.r.o.", displayName: "jqlive лавка",
      status: "APPROVED", countryCode: "CZ", city: "Praha",
      members: { create: [{ userId: owner.u.id, role: "OWNER" }, { userId: keeper.u.id, role: "EDITOR" }] },
    },
  });
  const wh = await prisma.warehouse.create({ data: { companyId: shop.id, kind: "WHOLESALE", name: "jqlive склад" } });
  await prisma.supplier.create({ data: { companyId: shop.id, name: "jqlive поставщик" } });
  const tea = await prisma.product.create({
    data: {
      slug: `jqlive-${randomBytes(4).toString("hex")}`, name: "jqlive чай", kind: "GOODS", category: "food", language: "ru",
      createdByCompanyId: shop.id, description: "Пробный товар", photos: [{ url: "/uploads/products/x.png" }],
      publishedAt: new Date(), publishConsentVersion: "wpp-1",
    },
  });
  await prisma.productOffer.create({ data: { companyId: shop.id, productId: tea.id, price: "9.50", currency: "EUR", unit: "pcs", status: "ACTIVE", lotTracking: true } });
  const r = await writeMovement({
    companyId: shop.id, actor: { kind: "user", userId: owner.u.id, name: null }, pointScope: [],
    movement: { kind: "RECEIPT", productId: tea.id, fromWarehouseId: null, toWarehouseId: wh.id, qty: 40, carrierName: null, trackingCode: null, expectedAt: null, note: null, lotCode: "JQ-1", unitCost: "2", costCurrency: "EUR" },
  });
  console.log(JSON.stringify({ owner: owner.token, keeper: keeper.token, company: shop.id, tea: tea.id, receipt: r.ok }));
}
main().finally(() => prisma.$disconnect());
