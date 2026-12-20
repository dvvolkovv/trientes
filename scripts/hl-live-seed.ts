/**
 * Посев живого прогона слайса HL (табель и начисления). Убирается
 * `scripts/hl-live-clean.ts`.
 *
 * Заводит предприятие с включённой бухгалтерией (от неё зависит модуль `hr`), троих
 * сотрудников с разными единицами ставки — час, оклад, процент с продаж — и по факту
 * каждого источника табеля: занятие, задачу, подписанный акт и чек.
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

function day(month: string, d: number): Date {
  return new Date(`${month}-${String(d).padStart(2, "0")}T09:00:00Z`);
}

async function main() {
  const now = new Date();
  const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;

  const owner = await user("hllive_owner", "Олег", "Владелец");
  const book = await user("hllive_book", "Берта", "Бухгалтер");
  const keeper = await user("hllive_keeper", "Кирилл", "Кладовщик");
  const trainer = await user("hllive_trainer", "Ирина", "Ветрова");
  const cashier = await user("hllive_cashier", "Анна", "Петрова");
  const admin = await user("hllive_admin", "Пётр", "Админов");

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: "HL live GmbH",
      displayName: "HL live студия",
      status: "APPROVED",
      country: "Austria",
      countryCode: "AT",
      city: "Wien",
      activities: ["classes", "goods"],
      accountingCurrency: "EUR",
      members: {
        create: [
          { userId: owner.id, role: "OWNER" },
          { userId: book.id, role: "VIEWER" },
          { userId: keeper.id, role: "VIEWER" },
          { userId: trainer.id, role: "VIEWER" },
          { userId: cashier.id, role: "VIEWER" },
          { userId: admin.id, role: "VIEWER" },
        ],
      },
    },
    select: { id: true },
  });

  const accountantRole = await prisma.companyTeamRole.create({
    data: { companyId: company.id, name: "Бухгалтер", permissions: { reports: "EDIT", sales: "VIEW" } },
    select: { id: true },
  });
  await prisma.companyMember.update({
    where: { companyId_userId: { companyId: company.id, userId: book.id } },
    data: { roleId: accountantRole.id, role: "VIEWER" },
  });

  // Кладовщик — своя роль без `reports`: ему табель не виден вовсе.
  const keeperRole = await prisma.companyTeamRole.create({
    data: { companyId: company.id, name: "Кладовщик", permissions: { warehouses: "EDIT", products: "VIEW" } },
    select: { id: true },
  });
  await prisma.companyMember.update({
    where: { companyId_userId: { companyId: company.id, userId: keeper.id } },
    data: { roleId: keeperRole.id, role: "VIEWER" },
  });

  const point = await prisma.companyPoint.create({
    data: {
      companyId: company.id,
      type: "SALES_OFFICE",
      name: "HL live зал",
      status: "APPROVED",
      lat: 48.2082,
      lon: 16.3738,
      city: "Wien",
      countryCode: "AT",
      timezone: "Europe/Vienna",
    },
    select: { id: true },
  });

  // Занятие с длительностью — единственный источник табеля, который знает часы.
  const product = await prisma.product.create({
    data: {
      name: "HL live хатха-йога",
      slug: `hllive-hatha-${randomBytes(3).toString("hex")}`,
      kind: "CLASS",
      category: "services",
      language: "ru",
      description: "Хатха-йога для живого прогона табеля: полтора часа в зале.",
      createdByCompanyId: company.id,
      publishedAt: new Date(),
      photos: [{ url: "/uploads/products/placeholder.jpg" }],
    },
    select: { id: true },
  });
  const offer = await prisma.productOffer.create({
    data: { companyId: company.id, productId: product.id, price: 18, currency: "EUR", unit: "place" },
    select: { id: true },
  });
  for (const d of [3, 10]) {
    await prisma.classSlot.create({
      data: {
        offerId: offer.id,
        companyId: company.id,
        productId: product.id,
        startsAt: day(month, d),
        endsAt: new Date(day(month, d).getTime() + 90 * 60000),
        timezone: "Europe/Vienna",
        capacity: 10,
        pointId: point.id,
        instructorUserId: trainer.id,
      },
    });
  }

  // Задача, закрытая кассиром: что сделано, но не сколько заняло.
  await prisma.companyTask.create({
    data: {
      companyId: company.id,
      title: "Инвентаризация витрины",
      status: "DONE",
      takenById: cashier.id,
      takenAt: day(month, 4),
      closedById: owner.id,
      closedAt: day(month, 4),
    },
  });

  // Чек кассира — по нему считается процент с продаж.
  const sale = await prisma.sale.create({
    data: {
      companyId: company.id,
      number: 1,
      pointId: point.id,
      currency: "EUR",
      total: 400,
      listTotal: 400,
      cashbackTotal: 0,
      payment: "CASH",
      createdById: cashier.id,
      createdAt: day(month, 5),
      status: "COMPLETED",
    },
    select: { id: true },
  });

  // Подписанный акт специалиста от имени компании. Нитка разговора у заказа обязательна
  // (DE: шаги заказа живут карточками в переписке человек↔человек).
  const thread = await prisma.specialistThread.create({
    data: { specialistUserId: trainer.id, customerUserId: owner.id },
    select: { id: true },
  });
  await prisma.serviceOrder.create({
    data: {
      thread: { connect: { id: thread.id } },
      specialist: { connect: { id: trainer.id } },
      customer: { connect: { id: owner.id } },
      number: 1,
      title: "Выездное занятие",
      status: "DONE",
      company: { connect: { id: company.id } },
      companyName: "HL live студия",
      actIssuedAt: day(month, 6),
      actSignedAt: day(month, 6),
    },
  });

  // Договоры: час, оклад, процент с продаж.
  const started = new Date(Date.UTC(now.getUTCFullYear() - 1, 0, 10));
  const contracts = [
    { user: trainer, position: "Преподаватель", rateAmount: 25, rateUnit: "HOUR" as const, number: 1 },
    { user: admin, position: "Администратор", rateAmount: 2500, rateUnit: "MONTH" as const, number: 2 },
    { user: cashier, position: "Кассир", rateAmount: 7.5, rateUnit: "PERCENT" as const, number: 3 },
  ];
  const ids: Record<string, string> = {};
  for (const c of contracts) {
    const row = await prisma.employmentContract.create({
      data: {
        companyId: company.id,
        userId: c.user.id,
        number: c.number,
        kind: "EMPLOYMENT",
        state: "ACTIVE",
        position: c.position,
        role: "VIEWER",
        rateAmount: c.rateAmount,
        rateCurrency: "EUR",
        rateUnit: c.rateUnit,
        startDate: started,
        noticeDays: 30,
        language: "ru",
        country: "AT",
        sentAt: started,
        sentById: owner.id,
        signedByPersonAt: started,
        signedByCompanyAt: started,
        signedByCompanyId: owner.id,
      },
      select: { id: true },
    });
    ids[c.user.username ?? c.position] = row.id;
  }
  await prisma.company.update({ where: { id: company.id }, data: { contractSeq: 3 } });

  console.log(
    JSON.stringify(
      {
        month,
        companyId: company.id,
        pointId: point.id,
        saleId: sale.id,
        contracts: ids,
        owner: { id: owner.id, token: owner.token },
        accountant: { id: book.id, token: book.token },
        keeper: { id: keeper.id, token: keeper.token },
        trainer: { id: trainer.id, token: trainer.token },
        cashier: { id: cashier.id, token: cashier.token },
        admin: { id: admin.id, token: admin.token },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
