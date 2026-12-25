/** Посев живого прогона слайса IP (стадии товаров, склады сами, «выложить на полку»). */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";
import { writeMovement } from "../src/lib/warehouse/movement-write";

async function main() {
  if (process.argv[2] === "receipt") {
    const c = await prisma.company.findFirstOrThrow({ where: { displayName: "iplive лавка" } });
    const main = await prisma.warehouse.findFirstOrThrow({ where: { companyId: c.id, kind: "WHOLESALE" } });
    const p = await prisma.product.findFirstOrThrow({ where: { name: "iplive чай" } });
    const r = await writeMovement({
      companyId: c.id,
      actor: { kind: "user", userId: c.ownerUserId, name: null },
      pointScope: [],
      movement: { kind: "RECEIPT", productId: p.id, fromWarehouseId: null, toWarehouseId: main.id, qty: 20, carrierName: null, trackingCode: null, expectedAt: null, note: null },
    });
    console.log(r);
    return;
  }
  const owner = await prisma.user.create({ data: { username: "iplive_owner", name: "IP Владелец", preferredLocale: "ru" } });
  const token = randomBytes(24).toString("hex");
  await prisma.session.create({ data: { sessionToken: token, userId: owner.id, expires: new Date(Date.now() + 7 * 864e5) } });
  const shop = await prisma.company.create({
    data: {
      ownerUserId: owner.id, legalName: "IP Shop s.r.o.", displayName: "iplive лавка",
      status: "APPROVED", countryCode: "CZ", city: "Praha",
      members: { create: [{ userId: owner.id, role: "OWNER" }] },
    },
  });
  for (const [name, type] of [["iplive Прага", "SHOP"], ["iplive сайт", "ONLINE"]] as const) {
    await prisma.companyPoint.create({
      data: { companyId: shop.id, type, status: "APPROVED", name, countryCode: "CZ", city: "Praha", address: "Náměstí 1", lat: 50.087, lon: 14.42 },
    });
  }
  const mk = (name: string, published: boolean) =>
    prisma.product.create({
      data: {
        slug: `iplive-${randomBytes(4).toString("hex")}`, name, kind: "GOODS", category: "food", language: "ru",
        createdByCompanyId: shop.id, description: "Пробный товар", photos: [{ url: "/uploads/products/x.png" }],
        publishedAt: published ? new Date() : null, publishConsentVersion: published ? "wpp-1" : null,
      },
    });
  const tea = await mk("iplive чай", true);
  const coffee = await mk("iplive кофе", true);
  await mk("iplive черновик", false);
  for (const p of [tea, coffee]) {
    await prisma.productOffer.create({ data: { companyId: shop.id, productId: p.id, price: "9.50", currency: "EUR", unit: "pcs", status: "ACTIVE", stockLowQty: "5" } });
  }
  console.log(JSON.stringify({ token, company: shop.id, tea: tea.id }));
}
main().finally(() => prisma.$disconnect());
