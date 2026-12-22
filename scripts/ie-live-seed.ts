/**
 * Посев живого прогона слайса IE (админка лояльности).
 *
 * Заводит временного владельца платформы со свежим сеансом и вторым фактором, двух
 * продавцов со ставками кэшбэка, двух покупателей и четыре чека — в валюте программы и
 * в чужой, живой и отменённый. Уборка — `scripts/ie-live-clean.ts`.
 */
import { prisma } from "@/lib/prisma";
import { randomBytes, randomUUID } from "node:crypto";

const TAG = "ielive";

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "IE live owner", role: "OWNER", preferredLocale: "ru" },
  });
  const token = randomBytes(24).toString("hex");
  const now = new Date();
  await prisma.session.create({
    data: {
      sessionToken: token,
      userId: owner.id,
      expires: new Date(now.getTime() + 7 * 86_400_000),
      createdAt: now,
      // Второй фактор сотрудника спрашивается калиткой админки (BA): для прогона
      // ставим штамп показа руками, как делала выгрузка 29.11.
      mfaAt: now,
    },
  });

  const buyers = await Promise.all([
    prisma.user.create({ data: { username: `${TAG}_anna`, name: "Анна", preferredLocale: "ru" } }),
    prisma.user.create({ data: { username: `${TAG}_pavel`, name: "Павел", preferredLocale: "ru" } }),
  ]);

  const mk = async (name: string, base: number | null) =>
    prisma.company.create({
      data: {
        ownerUserId: owner.id,
        legalName: `${name} s.r.o.`,
        displayName: name,
        country: "AT",
        city: "Wien",
        status: "APPROVED",
        cashbackBasePercent: base,
      },
    });
  const shop = await mk(`${TAG} лавка`, 3);
  const studio = await mk(`${TAG} студия`, null);
  await prisma.cashbackRule.create({ data: { companyId: studio.id, category: "services", percent: 7 } });

  const sale = async (
    companyId: string,
    number: number,
    currency: string,
    total: number,
    cashback: number,
    buyerUserId: string | null,
    cancelled = false,
  ) =>
    prisma.sale.create({
      data: {
        id: randomUUID(),
        companyId,
        number,
        currency,
        listTotal: total,
        total,
        cashbackTotal: cashback,
        payment: "CASH",
        status: cancelled ? "CANCELLED" : "COMPLETED",
        cancelledAt: cancelled ? new Date() : null,
        cancelReason: cancelled ? "живой прогон" : null,
        buyerUserId,
        buyerClaimedAt: buyerUserId ? new Date() : null,
      },
    });

  await sale(shop.id, 1, "EUR", 600, 18, buyers[0].id);
  await sale(shop.id, 2, "EUR", 120, 3.6, buyers[0].id);
  await sale(studio.id, 1, "EUR", 40, 2.8, buyers[1].id);
  await sale(shop.id, 3, "CZK", 2500, 75, buyers[1].id);
  await sale(shop.id, 4, "EUR", 999, 30, buyers[0].id, true);

  console.log(JSON.stringify({ ownerId: owner.id, token, shop: shop.id, studio: studio.id, buyers: buyers.map((b) => b.id) }, null, 2));
}

main().finally(() => prisma.$disconnect());
