/** Посев живого прогона слайса IV (сигналы AML). Уборка — `iv-live-clean.ts`. */
import { randomBytes } from "node:crypto";
import { Prisma, type StaffLevel } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { beginEnrollment } from "../src/lib/mfa/service";

const TAG = "ivlive";
async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({ data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5), createdAt: new Date(), mfaAt: new Date() } });
  return token;
}
async function staff(suffix: string, level: StaffLevel) {
  const user = await prisma.user.create({ data: { username: `${TAG}_${suffix}`, name: `IV ${suffix}`, preferredLocale: "ru", role: "STAFF" } });
  await prisma.staffMember.create({ data: { userId: user.id, title: suffix, accessReviewAt: new Date(Date.now() + 180 * 864e5) } });
  await prisma.staffGrant.create({ data: { userId: user.id, queue: "aml", level } });
  await beginEnrollment(user.id, `${user.username}@trientes.org`);
  await prisma.staffMfa.update({ where: { userId: user.id }, data: { confirmedAt: new Date() } });
  return { id: user.id, token: await session(user.id) };
}
async function main() {
  const owner = await prisma.user.create({ data: { username: `${TAG}_owner`, preferredLocale: "ru" } });
  const buyer = await prisma.user.create({ data: { username: `${TAG}_buyer`, preferredLocale: "ru" } });
  const shop = await prisma.company.create({
    data: { ownerUserId: owner.id, legalName: "IV Shop GmbH", displayName: `${TAG} лавка`, status: "APPROVED", countryCode: "AT", city: "Wien", members: { create: [{ userId: owner.id, role: "OWNER" }] } },
  });
  let n = 0;
  const sale = async (amount: number, at: Date, buyerUserId: string | null) =>
    prisma.sale.create({
      data: {
        companyId: shop.id, number: ++n, currency: "EUR", listTotal: new Prisma.Decimal(amount), total: new Prisma.Decimal(amount),
        cashbackTotal: new Prisma.Decimal(0), payment: "CASH", createdAt: at, buyerUserId,
        lines: { create: [{ name: "ivlive товар", unit: "pcs", qty: new Prisma.Decimal(1), listPrice: new Prisma.Decimal(amount), price: new Prisma.Decimal(amount), cashbackAmount: new Prisma.Decimal(0) }] },
      },
    });
  const now = Date.now();
  for (let i = 0; i < 12; i++) await sale(1000, new Date(now - (1 + i * 0.4) * 864e5), null);
  for (let i = 0; i < 5; i++) await sale(700, new Date(now - 3600_000 * (i + 1)), buyer.id);
  await prisma.company.update({ where: { id: shop.id }, data: { saleSeq: n } });
  const handler = await staff("handler", "HANDLE");
  const approver = await staff("approver", "APPROVE");
  console.log(JSON.stringify({ company: shop.id, handler, approver }));
}
main().finally(() => prisma.$disconnect());
