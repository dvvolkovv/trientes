/**
 * Посев живого прогона слайса FG (выгрузка своих данных и удаление учётной записи).
 * Снимает `scripts/fg-live-clean.ts`.
 *
 * Нужны разом:
 *  - **посетитель с данными** (`fglive_user`): аватар на диске, закладки, оценка,
 *    интерес, оповещение о цене, подписка на магазин, чек покупки, запись на занятие
 *    (чтобы проверить освобождение места), абонемент, доступ к курсу, отзыв с фото,
 *    вопрос, объявление мини-паспорта с кадром, профиль специалиста с бумагой досье,
 *    нитка с магазином и нитка с мастером, закрытый заказ услуги;
 *  - **владелец предприятия** (`fglive_boss`) — препятствие «у вас есть предприятие»;
 *  - **сотрудник платформы** (`fglive_staff`) — препятствие «снимите доступ»;
 *  - **мастер** (`fglive_pro`) с **живым** заказом от посетителя — третье препятствие
 *    проверяется на нём же;
 *  - занятие с ёмкостью 2, где одно место держит посетитель, а второй человек
 *    (`fglive_wait`) стоит в очереди: удаление обязано передать место ему.
 */
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";
import { generateTicketToken, hashTicketToken } from "../src/lib/classes/ticket";
import { avatarRoot } from "../src/lib/avatar";
import { dossierRoot } from "../src/lib/specialists/dossier-files";

const TAG = "fglive";
const PASSWORD = "fg-live-pass-5512";
const MIN = 60_000;
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6300010000050001" +
    "0d0a2db40000000049454e44ae426082",
  "hex",
);

async function mkUser(suffix: string, name: string, hash: string, role: "USER" | "STAFF" = "USER") {
  const user = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      name,
      role,
      passwordHash: hash,
      preferredLocale: "ru",
      email: `${TAG}_${suffix}@example.org`,
      accounts: {
        create: { provider: "credentials", providerAccountId: `${TAG}_${suffix}`, type: "credentials" },
      },
    },
    select: { id: true },
  });
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId: user.id, expires: new Date(Date.now() + 864e5), createdAt: new Date() },
  });
  return { id: user.id, token };
}

async function main() {
  const now = Date.now();
  const hash = await hashPassword(PASSWORD);
  const me = await mkUser("user", "Анна Уходящая", hash);
  const boss = await mkUser("boss", "Борис Владелец", hash);
  const staff = await mkUser("staff", "Семён Сотрудник", hash, "STAFF");
  const pro = await mkUser("pro", "Пётр Мастер", hash);
  const wait = await mkUser("wait", "Вера Ждущая", hash);

  // Аватар на диске: при удалении каталог человека обязан исчезнуть.
  const avatarName = `${randomBytes(12).toString("hex")}.png`;
  await mkdir(join(avatarRoot(), me.id), { recursive: true });
  await writeFile(join(avatarRoot(), me.id, avatarName), PNG);
  await prisma.user.update({
    where: { id: me.id },
    data: {
      image: `/uploads/avatars/${me.id}/${avatarName}`,
      firstName: "Анна",
      lastName: "Уходящая",
      phone: "+43 660 0000000",
      notifyEmail: true,
    },
  });

  // Кадры объявления и отзыва лежат в общем корне паспортов и стираются по именам.
  const productRoot = process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");
  await mkdir(productRoot, { recursive: true });
  const miniPhoto = `mp-${randomBytes(12).toString("hex")}.png`;
  const reviewPhoto = `rv-${randomBytes(12).toString("hex")}.png`;
  await writeFile(join(productRoot, miniPhoto), PNG);
  await writeFile(join(productRoot, reviewPhoto), PNG);

  const company = await prisma.company.create({
    data: {
      ownerUserId: boss.id,
      legalName: `${TAG} s.r.o.`,
      displayName: `${TAG} студия`,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Prague",
      address: "Dlouhá 14, 11000 Prague, Czechia",
      category: "wellness",
      timezone: "Europe/Prague",
      members: { create: [{ userId: boss.id, role: "OWNER" }] },
    },
    select: { id: true },
  });

  const point = await prisma.companyPoint.create({
    data: {
      companyId: company.id,
      type: "SALES_OFFICE",
      name: `${TAG} зал`,
      status: "APPROVED",
      lat: 50.0881,
      lon: 14.4221,
      countryCode: "CZ",
      city: "Prague",
      address: "Dlouhá 14, Prague",
      timezone: "Europe/Prague",
    },
    select: { id: true },
  });

  const klass = await prisma.product.create({
    data: {
      slug: `${TAG}-hatha`,
      name: `${TAG} хатха-йога`,
      kind: "CLASS",
      category: "health",
      language: "ru",
      description: "Временный паспорт занятия живого прогона FG.",
      createdByCompanyId: company.id,
      publishedAt: new Date(),
      publishedById: boss.id,
      publishConsentVersion: "wpp-1",
      photos: [{ url: "/uploads/products/fglive-stub.jpg", label: "кадр" }],
    },
    select: { id: true },
  });
  const goods = await prisma.product.create({
    data: {
      slug: `${TAG}-tea`,
      name: `${TAG} чай`,
      kind: "GOODS",
      category: "food",
      language: "ru",
      description: "Временный паспорт товара живого прогона FG.",
      createdByCompanyId: company.id,
      publishedAt: new Date(),
      publishedById: boss.id,
      publishConsentVersion: "wpp-1",
      photos: [{ url: "/uploads/products/fglive-stub.jpg", label: "кадр" }],
    },
    select: { id: true },
  });

  const offerClass = await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: klass.id,
      price: 18,
      currency: "EUR",
      unit: "place",
      status: "ACTIVE",
      cancelCutoffHours: 24,
    },
    select: { id: true },
  });
  const offerGoods = await prisma.productOffer.create({
    data: { companyId: company.id, productId: goods.id, price: 9, currency: "EUR", unit: "pcs", status: "ACTIVE" },
    select: { id: true },
  });

  // Занятие через три дня: ёмкость 2, одно место держит уходящий, второй человек ждёт.
  const slot = await prisma.classSlot.create({
    data: {
      offerId: offerClass.id,
      companyId: company.id,
      productId: klass.id,
      startsAt: new Date(now + 3 * 1440 * MIN),
      endsAt: new Date(now + 3 * 1440 * MIN + 60 * MIN),
      timezone: "Europe/Prague",
      capacity: 2,
      bookedSeats: 2,
      pointId: point.id,
      online: false,
      createdById: boss.id,
    },
    select: { id: true },
  });
  const ticket = generateTicketToken();
  await prisma.classBooking.create({
    data: {
      slotId: slot.id,
      userId: me.id,
      status: "BOOKED",
      ticketHash: hashTicketToken(ticket),
    },
  });
  // Второе место занято другим человеком, а Вера стоит в очереди: удаление уходящего
  // обязано передать освободившееся место ей, а не просто уменьшить счётчик.
  await prisma.classBooking.create({
    data: {
      slotId: slot.id,
      userId: boss.id,
      status: "BOOKED",
      ticketHash: hashTicketToken(generateTicketToken()),
    },
  });
  await prisma.classWaitlist.create({ data: { slotId: slot.id, userId: wait.id, status: "WAITING" } });

  // Чек покупки: остаётся у продавца и после удаления — покупатель в нём отвяжется.
  const sale = await prisma.sale.create({
    data: {
      companyId: company.id,
      number: 1,
      currency: "EUR",
      listTotal: 9,
      total: 9,
      cashbackTotal: 0,
      payment: "CASH",
      status: "COMPLETED",
      buyerUserId: me.id,
      createdById: boss.id,
      receiptTokenHash: randomBytes(16).toString("hex"),
      lines: {
        create: [
          {
            product: { connect: { id: goods.id } },
            name: `${TAG} чай`,
            unit: "pcs",
            qty: 1,
            listPrice: 9,
            price: 9,
            cashbackPercent: 0,
            cashbackAmount: 0,
          },
        ],
      },
    },
    select: { id: true, number: true },
  });

  // Абонемент, доступ к курсу, подписка, закладки, оценка, интерес, оповещение.
  await prisma.pass.create({
    data: {
      companyId: company.id,
      productId: klass.id,
      number: 1,
      holderUserId: me.id,
      status: "ACTIVE",
      totalVisits: 10,
      usedVisits: 1,
      validDays: 60,
      activatedAt: new Date(),
      expiresAt: new Date(now + 60 * 1440 * MIN),
      activationHash: randomBytes(16).toString("hex"),
      activationPrefix: "TRN-FG12",
      activationExpiresAt: new Date(now + 365 * 1440 * MIN),
      tokenHash: randomBytes(16).toString("hex"),
      issuedById: boss.id,
    },
  });
  await prisma.courseAccess.create({
    data: {
      productId: goods.id,
      userId: me.id,
      companyId: company.id,
      source: "MANUAL",
      grantedById: boss.id,
      expiresAt: new Date(now + 30 * 1440 * MIN),
    },
  });
  await prisma.companyFollow.create({ data: { userId: me.id, companyId: company.id } });
  await prisma.coinRating.create({ data: { userId: me.id, coinKey: "bitcoin", stars: 5 } });
  await prisma.cardWatchlist.create({ data: { userId: me.id, cardSlug: "taler" } });
  await prisma.userInterest.create({ data: { userId: me.id, key: "food", verdict: "LIKE" } });
  await prisma.priceAlert.create({
    data: { userId: me.id, coinId: "bitcoin", symbol: "BTC", op: "GTE", threshold: 100000 },
  });

  // Отзыв с фото и вопрос: публичные слова человека, уходят вместе с ним.
  await prisma.productReview.create({
    data: {
      productId: goods.id,
      companyId: company.id,
      userId: me.id,
      stars: 4,
      body: "Отзыв живого прогона FG: уйдёт вместе с учётной записью.",
      proof: "SALE",
      photos: [{ url: `/uploads/products/${reviewPhoto}` }],
    },
  });
  await prisma.productQuestion.create({
    data: { productId: goods.id, userId: me.id, body: "Вопрос живого прогона FG." },
  });

  // Объявление мини-паспорта с кадром на диске.
  await prisma.miniPassport.create({
    data: {
      authorUserId: me.id,
      title: `${TAG} помидоры`,
      description: "Объявление живого прогона FG.",
      categoryKey: "food",
      unit: "kg",
      price: 2.5,
      currency: "EUR",
      quantity: 5,
      publishedAt: new Date(),
      expiresAt: new Date(now + 14 * 1440 * MIN),
      zoneLat: 50.0881,
      zoneLon: 14.4221,
      radiusKm: 5,
      zoneLabel: "район Жижков",
      photos: [{ url: `/uploads/products/${miniPhoto}` }],
      homeFoodAck: true,
      moderation: "clean",
    },
  });

  // Профиль специалиста и бумага досье (файл в приватном корне).
  await prisma.specialistProfile.create({
    data: {
      userId: me.id,
      enabled: true,
      skills: ["tutor"],
      headline: "Профиль живого прогона FG",
      zoneLat: 50.0881,
      zoneLon: 14.4221,
      radiusKm: 6,
      zoneLabel: "центр",
      timezone: "Europe/Prague",
      availableNow: true,
    },
  });
  const docName = `${randomBytes(12).toString("hex")}.pdf`;
  await mkdir(join(dossierRoot(), me.id), { recursive: true });
  await writeFile(join(dossierRoot(), me.id, docName), Buffer.from("%PDF-1.4 fg live\n"));
  await prisma.specialistDocument.create({
    data: { userId: me.id, kind: "diploma", title: "Диплом FG", fileName: docName, size: 17, mime: "application/pdf" },
  });

  // Нитка с магазином и нитка с мастером: свои реплики в выгрузку входят.
  const thread = await prisma.customerThread.create({
    data: { companyId: company.id, customerUserId: me.id, lastMessageAt: new Date() },
    select: { id: true },
  });
  await prisma.customerMessage.create({
    data: { threadId: thread.id, side: "CUSTOMER", authorUserId: me.id, body: "Вопрос магазину от уходящего." },
  });
  await prisma.customerMessage.create({
    data: { threadId: thread.id, side: "STORE", authorUserId: boss.id, body: "Ответ магазина." },
  });

  const proThread = await prisma.specialistThread.create({
    data: { specialistUserId: pro.id, customerUserId: me.id, lastMessageAt: new Date() },
    select: { id: true },
  });
  await prisma.specialistMessage.create({
    data: { threadId: proThread.id, side: "CUSTOMER", authorUserId: me.id, body: "Моя реплика мастеру." },
  });
  await prisma.specialistMessage.create({
    data: { threadId: proThread.id, side: "SPECIALIST", authorUserId: pro.id, body: "Реплика мастера." },
  });

  // Живой заказ услуги — третье препятствие (проверяется у мастера и у заказчика).
  const order = await prisma.serviceOrder.create({
    data: {
      specialistUserId: pro.id,
      customerUserId: me.id,
      threadId: proThread.id,
      number: 1,
      title: "Заказ живого прогона FG",
      status: "ACCEPTED",
      address: "Dlouhá 14, Prague",
    },
    select: { id: true, status: true },
  });

  console.log(
    JSON.stringify(
      {
        users: { me: me.id, boss: boss.id, staff: staff.id, pro: pro.id, wait: wait.id },
        tokens: { me: me.token, boss: boss.token, staff: staff.token, pro: pro.token, wait: wait.token },
        companyId: company.id,
        slotId: slot.id,
        saleId: sale.id,
        orderId: order.id,
        files: {
          avatar: join(avatarRoot(), me.id, avatarName),
          miniPhoto: join(productRoot, miniPhoto),
          reviewPhoto: join(productRoot, reviewPhoto),
          dossier: join(dossierRoot(), me.id, docName),
        },
        password: PASSWORD,
      },
      null,
      2,
    ),
  );
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
