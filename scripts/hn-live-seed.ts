/**
 * Посев живого прогона слайса HN (возврат и спор). Убирается `scripts/hn-live-clean.ts`.
 *
 * Заводит предприятие-плательщика с точкой, полкой и товаром, продавца с правом кассы,
 * сотрудника **без** него, покупателя — и три чека на разные окна возврата:
 * свежий (окно открыто), старый (окно закрыто) и чек предприятия **без** срока возврата
 * (окна нет вовсе). Правила публикуются версией: окно считается по снимку той покупки.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";
import { beginEnrollment } from "../src/lib/mfa/service";
import type { StaffLevel } from "@prisma/client";

async function user(username: string, name: string) {
  const u = await prisma.user.create({
    data: { username, email: `${username}@example.test`, name, preferredLocale: "ru", role: "USER" },
    select: { id: true, username: true },
  });
  const token = randomBytes(24).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId: u.id, expires: new Date(Date.now() + 7 * 86400_000), createdAt: new Date() },
  });
  return { ...u, token };
}

/**
 * Сотрудник платформы с правом только на очередь споров: он не должен видеть ни KYB, ни
 * предприятия — ровно то, ради чего у споров своя очередь (мотив AS). Второй фактор
 * обязателен (BA), иначе любой экран админки уводит на его заведение.
 */
async function staff(suffix: string, name: string, grants: { queue: string; level: StaffLevel }[]) {
  const u = await prisma.user.create({
    data: { username: `hnlive_${suffix}`, name, preferredLocale: "ru", role: "STAFF" },
    select: { id: true, username: true },
  });
  await prisma.staffMember.create({
    data: { userId: u.id, title: name, accessReviewAt: new Date(Date.now() + 180 * 86400_000) },
  });
  for (const g of grants) {
    await prisma.staffGrant.create({ data: { userId: u.id, queue: g.queue, level: g.level } });
  }
  await beginEnrollment(u.id, `${u.username}@trientes.org`);
  await prisma.staffMfa.update({ where: { userId: u.id }, data: { confirmedAt: new Date() } });
  const token = randomBytes(24).toString("hex");
  await prisma.session.create({
    data: {
      sessionToken: token,
      userId: u.id,
      expires: new Date(Date.now() + 86400_000),
      createdAt: new Date(),
      mfaAt: new Date(),
    },
  });
  return { ...u, token };
}

async function main() {
  const owner = await user("hnlive_owner", "Ольга Владелец");
  const clerk = await user("hnlive_clerk", "Клим Кладовщик");
  const buyer = await user("hnlive_buyer", "Анна Покупатель");
  const checker = await staff("checker", "Проверяющий споров", [{ queue: "disputes", level: "APPROVE" }]);
  const approver = await staff("approver", "Второй подписывающий", [{ queue: "disputes", level: "APPROVE" }]);

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: "HN live GmbH",
      displayName: "HN live лавка",
      status: "APPROVED",
      country: "AT",
      countryCode: "AT",
      city: "Wien",
      activities: ["goods"],
      taxRegime: "VAT",
      taxNumber: "ATU00000000",
      returnDays: 14,
      returnPolicy: "Возврат в течение 14 дней при сохранной упаковке.",
    },
    select: { id: true, displayName: true },
  });
  await prisma.companyMember.create({ data: { companyId: company.id, userId: owner.id, role: "OWNER" } });

  // Кладовщик: своя роль без права кассы — он не должен видеть ни раздел, ни заявку.
  const role = await prisma.companyTeamRole.create({
    data: { companyId: company.id, name: "Кладовщик", permissions: { warehouses: "EDIT", products: "VIEW" } },
    select: { id: true },
  });
  await prisma.companyMember.create({
    data: { companyId: company.id, userId: clerk.id, role: "VIEWER", roleId: role.id },
  });

  // Опубликованные правила: окно возврата считается по снимку **этой** версии.
  await prisma.companyTerms.create({
    data: {
      companyId: company.id,
      version: 1,
      language: "ru",
      country: "AT",
      snapshot: { returnDays: 30, returnPolicy: "Возврат 30 дней.", items: [] },
      publishedById: owner.id,
    },
  });

  const point = await prisma.companyPoint.create({
    data: {
      companyId: company.id,
      type: "SHOP",
      name: "HN live точка",
      status: "APPROVED",
      lat: 48.2106,
      lon: 16.3769,
      city: "Wien",
      countryCode: "AT",
    },
    select: { id: true },
  });
  const shelf = await prisma.warehouse.create({
    data: { companyId: company.id, kind: "SHELF", name: "HN live полка", pointId: point.id, countryCode: "AT" },
    select: { id: true },
  });

  const product = await prisma.product.create({
    data: {
      name: "HN live чайник",
      slug: `hnlive-kettle-${randomBytes(3).toString("hex")}`,
      category: "home",
      kind: "GOODS",
      description: "Чайник живого прогона возврата: описание для публикации паспорта.",
      language: "ru",
      createdByCompanyId: company.id,
      publishedAt: new Date(),
      publishConsentVersion: "wpp-1",
      photos: [{ url: "/uploads/products/placeholder.png" }],
    },
    select: { id: true },
  });
  await prisma.productOffer.create({
    data: { companyId: company.id, productId: product.id, price: 40, currency: "EUR", unit: "pcs", taxPercent: 20 },
  });
  await prisma.stockBalance.create({
    data: { warehouseId: shelf.id, productId: product.id, qty: 10, lotKey: "", expiresAt: new Date("2999-01-01") },
  });

  async function receipt(input: { number: number; daysAgo: number; termsVersion: number | null }) {
    const at = new Date(Date.now() - input.daysAgo * 86400_000);
    const sale = await prisma.sale.create({
      data: {
        companyId: company.id,
        number: input.number,
        warehouseId: shelf.id,
        pointId: point.id,
        currency: "EUR",
        listTotal: 40,
        total: 40,
        cashbackTotal: 0,
        taxTotal: 6.67,
        taxRegime: "VAT",
        taxNumber: "ATU00000000",
        payment: "CASH",
        status: "COMPLETED",
        buyerUserId: buyer.id,
        buyerClaimedAt: at,
        createdById: owner.id,
        createdAt: at,
        termsVersion: input.termsVersion,
        lines: {
          create: [
            {
              productId: product.id,
              name: "HN live чайник",
              unit: "pcs",
              qty: 1,
              listPrice: 40,
              price: 40,
              cashbackAmount: 0,
              taxPercent: 20,
              taxAmount: 6.67,
            },
          ],
        },
      },
      select: { id: true, number: true },
    });
    // Расход с полки: его встречный приход и проверяет принятый возврат.
    const movement = await prisma.stockMovement.create({
      data: {
        companyId: company.id,
        productId: product.id,
        kind: "ISSUE",
        status: "DONE",
        fromWarehouseId: shelf.id,
        qty: 1,
        saleId: sale.id,
        createdById: owner.id,
      },
      select: { id: true },
    });
    return { ...sale, movementId: movement.id };
  }

  const fresh = await receipt({ number: 1, daysAgo: 1, termsVersion: 1 });
  const old = await receipt({ number: 2, daysAgo: 40, termsVersion: 1 });
  const noWindow = await receipt({ number: 3, daysAgo: 1, termsVersion: null });

  console.log(
    JSON.stringify(
      {
        owner: { username: owner.username, token: owner.token },
        clerk: { username: clerk.username, token: clerk.token },
        buyer: { username: buyer.username, token: buyer.token },
        checker: { username: checker.username, token: checker.token },
        approver: { username: approver.username, token: approver.token },
        companyId: company.id,
        productId: product.id,
        shelfId: shelf.id,
        sales: { fresh: fresh.id, old: old.id, noWindow: noWindow.id },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
