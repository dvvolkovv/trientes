/**
 * Посев живого прогона слайса HM (личная бухгалтерия самозанятого). Убирается
 * `scripts/hm-live-clean.ts`.
 *
 * Заводит мастера с профилем специалиста, заказчика и три заказа на все состояния бумаг:
 * свой заказ с подписанной сметой и подписанным актом (счёт и чек можно), свой заказ без
 * подписанной сметы (нельзя ничего) и заказ **от имени предприятия** (в личную
 * бухгалтерию он не идёт вовсе — граница ТЗ).
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

async function user(username: string, first: string, last: string) {
  const u = await prisma.user.create({
    data: {
      username,
      email: `${username}@example.test`,
      name: `${first} ${last}`,
      firstName: first,
      lastName: last,
      preferredLocale: "ru",
      role: "USER",
    },
    select: { id: true, username: true },
  });
  const token = randomBytes(24).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId: u.id, expires: new Date(Date.now() + 7 * 86400_000), createdAt: new Date() },
  });
  return { ...u, token };
}

async function main() {
  const pro = await user("hmlive_pro", "Пётр", "Мастеров");
  const client = await user("hmlive_client", "Анна", "Заказчикова");
  const other = await user("hmlive_other", "Олег", "Посторонний");

  await prisma.personProfile.create({ data: { userId: pro.id, countryCode: "AT", city: "Wien" } });
  await prisma.specialistProfile.create({
    data: { userId: pro.id, enabled: true, skills: ["electrician"], timezone: "Europe/Vienna", headline: "Электрик" },
  });

  // Предприятие — только чтобы завести заказ от его имени (граница ТЗ).
  const company = await prisma.company.create({
    data: {
      ownerUserId: pro.id,
      legalName: "HM live GmbH",
      displayName: "HM live мастерская",
      status: "APPROVED",
      country: "AT",
      city: "Wien",
    },
    select: { id: true, displayName: true },
  });
  await prisma.companyMember.create({ data: { companyId: company.id, userId: pro.id, role: "OWNER", canActForCompany: true } });

  const thread = await prisma.specialistThread.create({
    data: { specialistUserId: pro.id, customerUserId: client.id },
    select: { id: true },
  });

  async function order(input: { number: number; title: string; signed: boolean; act: boolean; company: boolean }) {
    const row = await prisma.serviceOrder.create({
      data: {
        number: input.number,
        specialistUserId: pro.id,
        customerUserId: client.id,
        threadId: thread.id,
        title: input.title,
        status: input.act ? "DONE" : input.signed ? "IN_PROGRESS" : "ACCEPTED",
        address: "Wien, Fleischmarkt 16",
        acceptedAt: new Date(),
        surveyAt: new Date(),
        surveyNotes: "Осмотр: щиток и проводка",
        ...(input.act ? { actIssuedAt: new Date(), actNotes: "Работа сдана", actSignedAt: new Date() } : {}),
        ...(input.company ? { companyId: company.id, companyName: company.displayName } : {}),
      },
      select: { id: true, number: true },
    });
    await prisma.serviceOrderQuote.create({
      data: {
        orderId: row.id,
        version: 1,
        currency: "EUR",
        lines: [{ name: "Замена автоматов", qty: 2, unit: "pcs", price: 45, sum: 90 }],
        total: 90,
        ...(input.signed ? { signedAt: new Date() } : {}),
      },
    });
    if (input.signed) {
      // Доп. работы отдельной подписанной версией: итог бумаги — сумма подписанных смет.
      await prisma.serviceOrderQuote.create({
        data: {
          orderId: row.id,
          version: 2,
          currency: "EUR",
          lines: [{ name: "Розетка в кухне", qty: 1, unit: "pcs", price: 30, sum: 30 }],
          total: 30,
          signedAt: new Date(),
        },
      });
    }
    return row;
  }

  const ready = await order({ number: 1, title: "hmlive щиток в квартире", signed: true, act: true, company: false });
  const noQuote = await order({ number: 2, title: "hmlive розетки на балконе", signed: false, act: false, company: false });
  const byCompany = await order({ number: 3, title: "hmlive проводка в офисе", signed: true, act: true, company: true });

  console.log(
    JSON.stringify(
      {
        pro: { username: pro.username, token: pro.token },
        client: { username: client.username, token: client.token },
        other: { username: other.username, token: other.token },
        orders: { ready: ready.id, noQuote: noQuote.id, byCompany: byCompany.id },
        companyId: company.id,
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
