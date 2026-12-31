/** Посев живого прогона KG: предприятие с бухгалтерией, владелец и наблюдатель с сеансами. Уборка — kg-live-clean.ts. */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

async function user(username: string, name: string) {
  const u = await prisma.user.create({ data: { username, name, preferredLocale: "ru", role: "USER" } });
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({ data: { userId: u.id, sessionToken: token, expires: new Date(Date.now() + 864e5) } });
  return { u, token };
}

async function main() {
  const owner = await user("kglive_owner", "KG владелец");
  const viewer = await user("kglive_viewer", "KG наблюдатель");
  const co = await prisma.company.create({
    data: {
      displayName: "kglive лавка", legalName: "kglive GmbH", ownerUserId: owner.u.id, status: "APPROVED",
      country: "Austria", countryCode: "AT", city: "Wien", accountingCurrency: "EUR", activities: ["goods"],
      members: { create: [{ userId: owner.u.id, role: "OWNER" }, { userId: viewer.u.id, role: "VIEWER" }] },
    },
  });
  await prisma.sale.create({
    data: {
      companyId: co.id, number: 1, currency: "EUR", listTotal: 24, total: 24, cashbackTotal: 0, taxTotal: 4, payment: "CASH", status: "COMPLETED",
      lines: { create: { name: "kglive чай", unit: "pcs", qty: 1, listPrice: 24, price: 24, cashbackAmount: 0, taxAmount: 4 } },
    },
  });
  console.log(JSON.stringify({ companyId: co.id, owner: owner.token, viewer: viewer.token }));
}
main().finally(() => prisma.$disconnect());
