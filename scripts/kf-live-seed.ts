/** Посев живого прогона KF: предприятие с валютой учёта, чеки, сертификат, монеты. Уборка — kf-live-clean.ts. */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

async function main() {
  const owner = await prisma.user.create({ data: { username: "kflive_owner", name: "KF владелец", preferredLocale: "ru", role: "USER" } });
  const co = await prisma.company.create({
    data: {
      displayName: "kflive лавка", legalName: "kflive GmbH", ownerUserId: owner.id, status: "APPROVED",
      country: "Austria", countryCode: "AT", city: "Wien", accountingCurrency: "EUR", activities: ["goods"],
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });
  const sale = (number: number, total: number, tax: number, status: "COMPLETED" | "CANCELLED") =>
    prisma.sale.create({
      data: {
        companyId: co.id, number, currency: "EUR", listTotal: total, total, cashbackTotal: 0, taxTotal: tax, payment: "CASH", status,
        lines: { create: { name: "kflive чай", unit: "pcs", qty: 1, listPrice: total, price: total, cashbackAmount: 0, taxAmount: tax } },
      },
    });
  await sale(1, 24, 4, "COMPLETED");
  await sale(2, 12, 2, "CANCELLED");
  await prisma.giftCertificate.create({
    data: {
      companyId: co.id, number: 1, currency: "EUR", amount: 50, balance: 50, expiresAt: new Date(Date.now() + 365 * 864e5),
      codeHash: randomBytes(16).toString("hex"), codePrefix: "TRN-KFLI", payment: "CASH",
    },
  });
  for (const [kind, amount, fiat] of [["RECEIPT", 0.0013, 118.3], ["CONVERSION", 0.001, 88]] as const) {
    await prisma.companyCryptoOperation.create({
      data: { companyId: co.id, kind, coin: "BTC", amount, rate: 90000, currency: "EUR", fiatAmount: fiat, happenedAt: new Date(), createdById: owner.id },
    });
  }
  console.log(co.id);
}
main().finally(() => prisma.$disconnect());
