/** Посев живого прогона слайса JH («Моя жизнь»). Уборка — `jh-live-clean.ts`. */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

async function main() {
  const mk = async (username: string, tz: string | null) => {
    const u = await prisma.user.create({ data: { username, name: username, preferredLocale: "ru", timezone: tz } });
    const token = randomBytes(24).toString("hex");
    await prisma.session.create({ data: { sessionToken: token, userId: u.id, expires: new Date(Date.now() + 7 * 864e5) } });
    return { u, token };
  };
  const owner = await mk("jhlive_owner", null);
  const me = await mk("jhlive_anna", "Europe/Vienna");
  const other = await mk("jhlive_other", null);
  const shop = await prisma.company.create({
    data: {
      ownerUserId: owner.u.id, legalName: "JH s.r.o.", displayName: "jhlive кофейня", status: "APPROVED",
      countryCode: "AT", city: "Wien", members: { create: [{ userId: owner.u.id, role: "OWNER" }] },
    },
  });
  const vienna = await prisma.companyPoint.create({
    data: { companyId: shop.id, name: "jhlive кофейня · Вена", type: "SHOP", lat: 48.2082, lon: 16.3738, city: "Вена", status: "APPROVED" },
  });
  const prague = await prisma.companyPoint.create({
    data: { companyId: shop.id, name: "jhlive кофейня · Прага", type: "SHOP", lat: 50.0875, lon: 14.4213, city: "Прага", status: "APPROVED" },
  });
  const now = Date.now();
  let n = 1;
  const sale = (pointId: string, daysAgo: number, total: string, buyer: string) =>
    prisma.sale.create({
      data: {
        companyId: shop.id, number: n++, pointId, currency: "EUR", listTotal: total, total, cashbackTotal: "0",
        payment: "CASH", buyerUserId: buyer, buyerClaimedAt: new Date(), createdAt: new Date(now - daysAgo * 864e5),
        lines: { create: [{ name: "Капучино", unit: "pcs", qty: "1", listPrice: total, price: total, cashbackAmount: "0" }] },
      },
    });
  const s1 = await sale(vienna.id, 1, "4.50", me.u.id);
  await sale(prague.id, 0, "3.90", me.u.id);
  await sale(prague.id, 0, "9.99", other.u.id);
  console.log(JSON.stringify({ me: me.token, other: other.token, sale: s1.id }));
}
main().finally(() => prisma.$disconnect());
