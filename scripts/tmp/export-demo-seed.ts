/**
 * Посев временных данных для выгрузки сайта (снимки экранов и тексты страниц).
 * Снимает `export-demo-clean.ts`.
 *
 *   npx tsx scripts/tmp/export-demo-seed.ts
 *
 * Своё предприятие и свои учётные записи: живые данные чужих предприятий и людей
 * прогон не трогает. Нужны все разделы кабинета сразу, иначе на снимках будут
 * пустые экраны, по которым нельзя составить ТЗ.
 */
import { randomBytes, createHash } from "node:crypto";
import { mkdirSync, copyFileSync } from "node:fs";
import { prisma } from "../../src/lib/prisma";
import { hashPassword } from "../../src/lib/password";

const TAG = "expdemo";
const PASSWORD = "export-demo-pass-2911";

async function mkUser(suffix: string, name: string, hash: string, role: "USER" | "OWNER" = "USER") {
  const user = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      name,
      email: `${TAG}.${suffix}@example.org`,
      role,
      passwordHash: hash,
      preferredLocale: "ru",
      accounts: { create: { provider: "credentials", providerAccountId: `${TAG}_${suffix}`, type: "credentials" } },
    },
    select: { id: true },
  });
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: {
      sessionToken: token,
      userId: user.id,
      expires: new Date(Date.now() + 2 * 864e5),
      createdAt: new Date(),
      // Второй фактор показан в этом сеансе: у роли сотрудника иначе любая
      // страница админки увела бы на экран заведения фактора (слайс BA).
      mfaAt: role === "OWNER" ? new Date() : null,
    },
  });
  return { id: user.id, token };
}

function hoursAgo(h: number) { return new Date(Date.now() - h * 3600_000); }
function daysAgo(d: number, hour = 12) {
  const at = new Date();
  at.setUTCDate(at.getUTCDate() - d);
  at.setUTCHours(hour, 0, 0, 0);
  return at;
}

async function main() {
  const hash = await hashPassword(PASSWORD);
  const owner = await mkUser("owner", "Пётр Демонстрационный", hash);
  const keeper = await mkUser("keeper", "Кладовщик демо", hash);
  const marketer = await mkUser("mkt", "Маркетолог демо", hash);
  const buyer = await mkUser("buyer", "Покупатель демо", hash);
  const staff = await mkUser("staff", "Модератор демо", hash, "OWNER");

  // Сотрудник платформы: фактор заведён (ключ негодный — код мы не проверяем,
  // сеанс уже помечен показанным), права на все очереди.
  await prisma.staffMfa.create({
    data: { userId: staff.id, kind: "TOTP", secretEnc: "export-demo-not-a-real-key", confirmedAt: new Date() },
  });

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} Demo s.r.o.`,
      displayName: "Демо-магазин «Зерно»",
      registrationNumber: "12345678",
      taxNumber: "CZ12345678",
      status: "APPROVED",
      reviewedAt: daysAgo(20),
      countryCode: "CZ",
      country: "Czechia",
      city: "Prague",
      street: "Dlouhá",
      houseNumber: "16",
      postalCode: "11000",
      address: "Dlouhá 16, 11000 Prague, Czechia",
      phone: "+420 222 333 444",
      email: `${TAG}.shop@example.org`,
      website: "https://example.org",
      socials: { instagram: "https://instagram.com/example" },
      description:
        "Демонстрационное предприятие выгрузки: обжарка кофе и чай на развес. Принимаем крипту и наличные, кэшбэк начисляем на весь ассортимент.",
      category: "grocery",
      industry: "retail",
      timezone: "Europe/Prague",
      hours: {
        mon: [["09:00", "19:00"]], tue: [["09:00", "19:00"]], wed: [["09:00", "19:00"]],
        thu: [["09:00", "19:00"]], fri: [["09:00", "21:00"]], sat: [["10:00", "16:00"]], sun: [],
      },
      acceptedCoinIds: ["bitcoin", "ethereum", "tether"],
      acceptedCardIds: ["taler"],
      paymentMethods: ["cash", "card"],
      returnPolicy: "Возврат нераспечатанной упаковки в течение 14 дней по чеку.",
      returnDays: 14,
      cashbackBasePercent: 3,
      kybStatus: "APPROVED",
      kybReviewedAt: daysAgo(18),
      members: { create: [{ userId: owner.id, role: "OWNER" }] },
    },
    select: { id: true },
  });

  // Логотип и фотография: берём свой же знак из public — чужих файлов не трогаем.
  const logoDir = `/var/www/trientes-uploads/companies/${company.id}`;
  mkdirSync(logoDir, { recursive: true });
  copyFileSync("public/logo.png", `${logoDir}/${TAG}-logo.png`);
  const logoUrl = `/uploads/companies/${company.id}/${TAG}-logo.png`;
  mkdirSync("/var/www/trientes-uploads/products", { recursive: true });
  copyFileSync("public/logo.png", `/var/www/trientes-uploads/products/${TAG}-photo.png`);
  mkdirSync("/var/www/trientes-uploads/ads", { recursive: true });
  copyFileSync("public/logo.png", `/var/www/trientes-uploads/ads/${TAG}-banner.png`);
  await prisma.company.update({ where: { id: company.id }, data: { logoUrl } });

  const pointA = await prisma.companyPoint.create({
    data: {
      companyId: company.id, type: "SHOP", name: "Демо-точка на Длоугой", status: "APPROVED",
      lat: 50.0881, lon: 14.4221, countryCode: "CZ", city: "Prague", address: "Dlouhá 16, Prague",
      timezone: "Europe/Prague", category: "grocery", logoUrl,
      acceptedCoinIds: ["bitcoin", "ethereum"], acceptedCardIds: ["taler"],
      hours: { mon: [["09:00", "19:00"]], tue: [["09:00", "19:00"]], wed: [["09:00", "19:00"]], thu: [["09:00", "19:00"]], fri: [["09:00", "21:00"]], sat: [["10:00", "16:00"]], sun: [] },
      reviewedAt: daysAgo(19),
    },
    select: { id: true },
  });
  const pointB = await prisma.companyPoint.create({
    data: {
      companyId: company.id, type: "POS", name: "Демо-точка на Револючни", status: "APPROVED",
      lat: 50.0905, lon: 14.4305, countryCode: "CZ", city: "Prague", address: "Revoluční 1, Prague",
      timezone: "Europe/Prague", category: "grocery", acceptedCoinIds: ["bitcoin"], reviewedAt: daysAgo(19),
    },
    select: { id: true },
  });
  // Третья точка ждёт модератора: её дело и даёт содержимое очереди админки и
  // раздела «Ваши заявки» в кабинете.
  const pointPending = await prisma.companyPoint.create({
    data: {
      companyId: company.id, type: "ATM", name: "Демо-банкомат у вокзала", status: "PENDING",
      lat: 50.0835, lon: 14.4356, countryCode: "CZ", city: "Prague", address: "Wilsonova 8, Prague",
      timezone: "Europe/Prague", category: "atm", acceptedCoinIds: ["bitcoin"],
    },
    select: { id: true },
  });

  const kase = await prisma.complianceCase.create({
    data: {
      subjectType: "POINT", subjectId: pointPending.id, status: "IN_REVIEW", risk: "MEDIUM",
      title: "Демо-банкомат у вокзала", applicantUserId: owner.id, assigneeId: staff.id,
      openedAt: hoursAgo(30), dueAt: new Date(Date.now() + 2 * 864e5), slaSeconds: 3 * 24 * 3600,
      firstResponseAt: hoursAgo(20),
      events: {
        create: [
          { kind: "OPENED", actorSide: "APPLICANT", actorId: owner.id, createdAt: hoursAgo(30) },
          { kind: "CLAIMED", actorId: staff.id, createdAt: hoursAgo(22) },
          { kind: "MESSAGE_SENT", actorId: staff.id, createdAt: hoursAgo(20) },
        ],
      },
      messages: {
        create: [
          { side: "STAFF", authorId: staff.id, body: "Здравствуйте! Пришлите, пожалуйста, фотографию вывески у банкомата.", createdAt: hoursAgo(20), readByApplicantAt: hoursAgo(19) },
          { side: "APPLICANT", authorId: owner.id, body: "Добрый день, сделаем сегодня вечером и пришлём.", createdAt: hoursAgo(18) },
        ],
      },
    },
    select: { id: true },
  });

  // Команда: кладовщик с участком из одной точки и маркетолог.
  const keeperRole = await prisma.companyTeamRole.create({
    data: { companyId: company.id, name: "Кладовщик", permissions: { points: "VIEW", products: "VIEW", warehouses: "EDIT", tasks: "VIEW", supply: "VIEW", sales: "EDIT" } },
    select: { id: true },
  });
  const mktRole = await prisma.companyTeamRole.create({
    data: { companyId: company.id, name: "Маркетолог", permissions: { card: "EDIT", products: "VIEW", pricing: "EDIT", tasks: "VIEW", promos: "EDIT", customers: "EDIT" } },
    select: { id: true },
  });
  const keeperMember = await prisma.companyMember.create({
    data: { companyId: company.id, userId: keeper.id, role: "VIEWER", roleId: keeperRole.id },
    select: { id: true },
  });
  await prisma.companyMemberPoint.create({ data: { memberId: keeperMember.id, pointId: pointA.id } });
  await prisma.companyMember.create({ data: { companyId: company.id, userId: marketer.id, role: "VIEWER", roleId: mktRole.id } });

  // Публичные бумаги предприятия (слайс BV).
  await prisma.companyDocument.create({
    data: { companyId: company.id, kind: "return_policy", title: "Условия возврата", linkUrl: "https://example.org/returns", publishedAt: daysAgo(10), uploadedById: owner.id },
  });
  await prisma.companyDocument.create({
    data: { companyId: company.id, kind: "other", kindCustom: "Лицензия на торговлю", title: "Лицензия №77", linkUrl: "https://example.org/license", publishedAt: daysAgo(10), uploadedById: owner.id },
  });

  const tea = await prisma.product.create({
    data: {
      slug: `${TAG}-tea`, name: "Чай «Демо» листовой, 100 г", brand: "Демо", category: "food", language: "ru",
      gtin: "4006381333931",
      description: "Демонстрационный паспорт товара выгрузки. Листовой чай в фольгированной упаковке, вес 100 грамм, срок хранения два года.",
      usage: "Заваривать 3 минуты водой 90 °C.", ingredients: "Чёрный чай 100 %.",
      attributes: [{ key: "Вес", value: "100", unit: "г" }],
      photos: [`/uploads/products/${TAG}-photo.png`],
      createdByCompanyId: company.id, ownerCompanyId: company.id,
    },
    select: { id: true, slug: true },
  });
  const coffee = await prisma.product.create({
    data: {
      slug: `${TAG}-coffee`, name: "Кофе «Демо» в зернах, 250 г", category: "food", language: "ru",
      description: "Второй демонстрационный паспорт выгрузки: кофе средней обжарки, 250 грамм, помол на выбор покупателя.",
      createdByCompanyId: company.id,
    },
    select: { id: true, slug: true },
  });
  const lesson = await prisma.product.create({
    data: {
      slug: `${TAG}-tasting`, name: "Дегустация кофе, 1 час", category: "services", language: "ru",
      description: "Демонстрационная услуга выгрузки: часовая дегустация с обжарщиком, до шести человек, запись по телефону.",
      createdByCompanyId: company.id,
    },
    select: { id: true, slug: true },
  });

  const shelfA = await prisma.warehouse.create({ data: { companyId: company.id, name: "Полка на Длоугой", kind: "SHELF", pointId: pointA.id }, select: { id: true } });
  const shelfB = await prisma.warehouse.create({ data: { companyId: company.id, name: "Полка на Револючни", kind: "SHELF", pointId: pointB.id }, select: { id: true } });
  const central = await prisma.warehouse.create({ data: { companyId: company.id, name: "Оптовый склад", kind: "WHOLESALE", address: "Prague, Holešovice" }, select: { id: true } });

  await prisma.stockBalance.create({ data: { warehouseId: shelfA.id, productId: tea.id, qty: 26 } });
  await prisma.stockBalance.create({ data: { warehouseId: shelfA.id, productId: coffee.id, qty: 4 } });
  await prisma.stockBalance.create({ data: { warehouseId: shelfB.id, productId: tea.id, qty: 0 } });
  await prisma.stockBalance.create({ data: { warehouseId: central.id, productId: tea.id, qty: 120 } });
  await prisma.stockMovement.create({ data: { companyId: company.id, productId: tea.id, kind: "RECEIPT", status: "DONE", toWarehouseId: central.id, qty: 150, createdById: keeper.id, createdAt: daysAgo(9) } });
  await prisma.stockMovement.create({ data: { companyId: company.id, productId: tea.id, kind: "TRANSFER", status: "DONE", fromWarehouseId: central.id, toWarehouseId: shelfA.id, qty: 30, createdById: keeper.id, createdAt: daysAgo(8) } });
  await prisma.stockMovement.create({ data: { companyId: company.id, productId: coffee.id, kind: "TRANSFER", status: "IN_TRANSIT", fromWarehouseId: central.id, toWarehouseId: shelfB.id, qty: 24, carrierName: "DPD", trackingCode: "DEMO-7781", shippedAt: hoursAgo(10), createdById: keeper.id } });

  await prisma.productOffer.create({ data: { companyId: company.id, productId: tea.id, price: 180, currency: "CZK", unit: "pcs", status: "ACTIVE", cashbackPercent: 5, saleRules: "Скидка 10 % при покупке от пяти упаковок." } });
  await prisma.productOffer.create({ data: { companyId: company.id, productId: coffee.id, price: 320, currency: "CZK", unit: "pcs", status: "ACTIVE" } });
  await prisma.productOffer.create({ data: { companyId: company.id, productId: lesson.id, price: 600, currency: "CZK", unit: "hour", status: "ACTIVE", onlineUrl: "https://example.org/booking" } });
  await prisma.cashbackRule.create({ data: { companyId: company.id, category: "food", percent: 7 } });

  // Поставщик и заказ поставки.
  const supplier = await prisma.supplier.create({ data: { companyId: company.id, name: "Демо-поставщик «Караван»", contactName: "Яна", email: "supplier@example.org", phone: "+420 111 222 333" }, select: { id: true } });
  const order = await prisma.supplyOrder.create({
    data: {
      companyId: company.id, supplierId: supplier.id, warehouseId: central.id, status: "SHIPPED",
      currency: "CZK", expectedAt: daysAgo(-2), confirmedEta: daysAgo(-3), note: "Везти в будний день до обеда.",
      sentAt: daysAgo(4), confirmedAt: daysAgo(3), shippedAt: hoursAgo(26), createdById: owner.id,
      lines: { create: [{ productId: tea.id, qty: 100, price: 95, unit: "pcs" }, { productId: coffee.id, qty: 40, price: 210, unit: "pcs" }] },
    },
    select: { id: true },
  });
  await prisma.reorderRule.create({ data: { companyId: company.id, warehouseId: shelfA.id, productId: coffee.id, supplierId: supplier.id, minQty: 10, targetQty: 50 } });

  // Задачи команды.
  await prisma.companyTask.create({ data: { companyId: company.id, title: "Разложить чай на полку", status: "NEW", priority: "NORMAL", createdById: owner.id, assigneeId: keeper.id, assignedAt: hoursAgo(5), pointId: pointA.id, productId: tea.id, dueAt: daysAgo(-2, 23), details: "Пришла поставка, нужно вынести на витрину." } });
  await prisma.companyTask.create({ data: { companyId: company.id, title: "Пересчитать кофе на складе", status: "IN_PROGRESS", priority: "HIGH", createdById: owner.id, assigneeId: keeper.id, assignedAt: daysAgo(4), takenById: keeper.id, takenAt: daysAgo(3), warehouseId: central.id, dueAt: daysAgo(1, 23) } });
  await prisma.companyTask.create({ data: { companyId: company.id, title: "Обновить витрину к выходным", status: "ON_REVIEW", priority: "NORMAL", createdById: owner.id, assigneeId: marketer.id, assignedAt: daysAgo(2), takenById: marketer.id, takenAt: daysAgo(2), submittedById: marketer.id, submittedAt: hoursAgo(4) } });
  await prisma.companyTask.create({ data: { companyId: company.id, title: "Заказать стаканы", status: "DONE", priority: "LOW", createdById: owner.id, assigneeId: keeper.id, closedById: owner.id, closedAt: hoursAgo(30) } });

  // Общий чат команды.
  await prisma.companyChatMessage.create({ data: { companyId: company.id, authorUserId: owner.id, body: `Доброе утро! @${TAG}_keeper, поставка придёт после обеда.`, mentions: [keeper.id], createdAt: hoursAgo(6) } });
  await prisma.companyChatMessage.create({ data: { companyId: company.id, authorUserId: keeper.id, body: "Принял, встречу и разложу.", mentions: [], createdAt: hoursAgo(5) } });

  // Акция и баннер.
  await prisma.merchantPromo.create({ data: { companyId: company.id, title: "Минус 10 % на чай", body: "До конца недели весь листовой чай со скидкой десять процентов.", startsAt: daysAgo(2), endsAt: daysAgo(-5), productId: tea.id, pointId: pointA.id, sentAt: daysAgo(1) } });
  const ad = await prisma.companyAd.create({
    data: {
      companyId: company.id, kind: "PROMO", title: "Дегустация в субботу", body: "Приходите в субботу на дегустацию новой обжарки: бесплатно, с 11 до 14.",
      language: "ru", mediaKind: "IMAGE", mediaUrl: `/uploads/ads/${TAG}-banner.png`,
      slides: [{ kind: "IMAGE", url: `/uploads/ads/${TAG}-banner.png` }],
      promoCode: "DEMO10", status: "PUBLISHED", startsAt: daysAgo(2), endsAt: daysAgo(-10),
      action: "PRODUCT", productId: lesson.id, placeName: "Демо-точка на Длоугой", placeAddress: "Dlouhá 16, Prague",
      placeLat: 50.0881, placeLon: 14.4221, placeAcceptedCoinIds: ["bitcoin"], placePaymentMethods: ["cash"],
      submittedAt: daysAgo(3), decidedAt: daysAgo(2), sortOrder: 0, createdById: owner.id,
    },
    select: { id: true },
  });
  await prisma.companyAd.create({
    data: { companyId: company.id, kind: "NEWS", title: "Черновик объявления", body: "Текст, который ещё не отправляли модератору.", language: "ru", mediaKind: "IMAGE", mediaUrl: `/uploads/ads/${TAG}-banner.png`, status: "DRAFT", createdById: owner.id, sortOrder: 1 },
  });

  // Подписка и переписка покупателя.
  await prisma.companyFollow.create({ data: { companyId: company.id, userId: buyer.id } });
  const thread = await prisma.customerThread.create({ data: { companyId: company.id, customerUserId: buyer.id, customerReadAt: hoursAgo(2), lastMessageAt: hoursAgo(3) }, select: { id: true } });
  await prisma.customerMessage.create({ data: { threadId: thread.id, side: "CUSTOMER", authorUserId: buyer.id, body: "Здравствуйте! Кофе в зёрнах ещё есть?", createdAt: hoursAgo(5) } });
  await prisma.customerMessage.create({ data: { threadId: thread.id, side: "STORE", authorUserId: owner.id, body: "Добрый день! Да, 4 упаковки на Длоугой, привезём ещё в пятницу.", createdAt: hoursAgo(3) } });

  // Чеки кассы: обычный, крипто-чек с привязкой покупателя и отменённый.
  const receiptToken = randomBytes(16).toString("hex");
  await prisma.sale.create({
    data: {
      companyId: company.id, number: 1, warehouseId: shelfA.id, pointId: pointA.id, currency: "CZK",
      listTotal: 540, total: 520, cashbackTotal: 26, payment: "CASH", status: "COMPLETED",
      createdById: owner.id, createdAt: hoursAgo(7),
      lines: { create: [{ productId: tea.id, name: "Чай «Демо» листовой, 100 г", unit: "pcs", qty: 3, listPrice: 180, price: 173.33, cashbackPercent: 5, cashbackAmount: 26 }] },
    },
  });
  const sale2 = await prisma.sale.create({
    data: {
      companyId: company.id, number: 2, warehouseId: shelfA.id, pointId: pointA.id, currency: "CZK",
      listTotal: 920, total: 920, cashbackTotal: 46, payment: "CRYPTO", status: "COMPLETED",
      payCoin: "BTC", payRate: 2100000, payCoinAmount: 0.00043810, payAddress: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
      payTxHash: "9f0b0c7a1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f60718293a4b5c6d7e8f9a0b1c2",
      buyerUserId: buyer.id, buyerClaimedAt: hoursAgo(2),
      receiptTokenHash: createHash("sha256").update(receiptToken).digest("hex"),
      receiptExpiresAt: new Date(Date.now() + 30 * 864e5),
      createdById: owner.id, createdAt: hoursAgo(3),
      lines: { create: [{ productId: coffee.id, name: "Кофе «Демо» в зернах, 250 г", unit: "pcs", qty: 2, listPrice: 320, price: 320, cashbackPercent: 5, cashbackAmount: 32 }, { productId: lesson.id, name: "Дегустация кофе, 1 час", unit: "hour", qty: 1, listPrice: 280, price: 280, cashbackPercent: 5, cashbackAmount: 14 }] },
    },
    select: { id: true },
  });
  await prisma.sale.create({
    data: {
      companyId: company.id, number: 3, pointId: pointB.id, currency: "CZK", listTotal: 180, total: 180,
      cashbackTotal: 9, payment: "CARD", status: "CANCELLED", cancelReason: "покупатель передумал",
      cancelledAt: hoursAgo(1), cancelledById: owner.id, createdById: owner.id, createdAt: hoursAgo(2),
      lines: { create: [{ productId: tea.id, name: "Чай «Демо» листовой, 100 г", unit: "pcs", qty: 1, listPrice: 180, price: 180, cashbackPercent: 5, cashbackAmount: 9 }] },
    },
  });
  await prisma.company.update({ where: { id: company.id }, data: { saleSeq: 3 } });

  // Криптоучёт: адреса и операции.
  await prisma.companyCryptoAddress.create({ data: { companyId: company.id, coin: "BTC", address: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4", addressKey: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4", label: "Касса на Длоугой", family: "bitcoin", createdById: owner.id } });
  await prisma.companyCryptoAddress.create({ data: { companyId: company.id, coin: "USDT", address: "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", addressKey: "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed", label: "Онлайн-оплата", family: null, createdById: owner.id } });
  await prisma.companyCryptoOperation.create({ data: { companyId: company.id, kind: "RECEIPT", coin: "BTC", amount: 0.00043810, rate: 2100000, currency: "CZK", fiatAmount: 920, happenedAt: hoursAgo(3), address: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4", txHash: "9f0b0c7a1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f60718293a4b5c6d7e8f9a0b1c2", createdById: owner.id } });
  await prisma.companyCryptoOperation.create({ data: { companyId: company.id, kind: "CONVERSION", coin: "BTC", amount: 0.0002, rate: 2150000, currency: "CZK", fiatAmount: 430, happenedAt: hoursAgo(1), note: "Продано на обмене в фиат.", createdById: owner.id } });

  // Автоматизация: правило, события, ключ API.
  await prisma.companyRule.create({
    data: {
      companyId: company.id, name: "Крупный чек — уведомить владельца", trigger: "SALE_COMPLETED",
      conditions: { minTotal: 500, currency: "CZK" }, action: "NOTIFY",
      params: { userId: owner.id, text: "Крупная продажа: чек № {number} на {total}." },
      enabled: true, firedCount: 2, lastFiredAt: hoursAgo(3), createdById: owner.id,
    },
  });
  await prisma.companyRule.create({
    data: {
      companyId: company.id, name: "Кончился товар — задача кладовщику", trigger: "STOCK_OUT",
      conditions: {}, action: "TASK",
      params: { title: "Пополнить {product} на {warehouse}", assigneeId: keeper.id, dueInDays: 1, priority: "HIGH" },
      enabled: true, firedCount: 1, lastFiredAt: daysAgo(1), createdById: owner.id,
    },
  });
  await prisma.companyEvent.create({ data: { companyId: company.id, kind: "SALE_COMPLETED", source: "SYSTEM", subject: "Чек № 2", data: { number: 2, total: "920", currency: "CZK" }, actorUserId: owner.id, createdAt: hoursAgo(3) } });
  await prisma.companyEvent.create({ data: { companyId: company.id, kind: "STOCK_OUT", source: "SYSTEM", subject: "Чай «Демо» листовой, 100 г", data: { product: "Чай «Демо» листовой, 100 г", warehouse: "Полка на Револючни" }, createdAt: daysAgo(1) } });
  const apiKey = `tri_${randomBytes(18).toString("hex")}`;
  await prisma.merchantApiKey.create({ data: { companyId: company.id, name: "1С бухгалтера (демо)", prefix: apiKey.slice(0, 8), keyHash: createHash("sha256").update(apiKey).digest("hex"), createdById: owner.id, lastUsedAt: hoursAgo(9) } });

  // Личный кабинет покупателя: закладки, оценки, алерты, интересы, оценка монеты.
  await prisma.watchlist.createMany({ data: [{ userId: buyer.id, coinId: "bitcoin" }, { userId: buyer.id, coinId: "ethereum" }] });
  await prisma.cardWatchlist.create({ data: { userId: buyer.id, cardSlug: "taler" } });
  await prisma.coinRating.create({ data: { userId: buyer.id, coinKey: "bitcoin", stars: 5 } });
  await prisma.priceAlert.create({ data: { userId: buyer.id, coinId: "bitcoin", symbol: "BTC", op: "GTE", threshold: 100000 } });
  await prisma.priceAlert.create({ data: { userId: buyer.id, coinId: "ethereum", symbol: "ETH", op: "LTE", threshold: 2000 } });
  await prisma.geoAlert.create({ data: { userId: buyer.id, countryCode: "CZ" } });
  await prisma.userInterest.createMany({ data: [{ userId: buyer.id, key: "food", verdict: "LIKE" }, { userId: buyer.id, key: "fuel", verdict: "LIKE" }, { userId: buyer.id, key: "lodging", verdict: "DISLIKE" }] });

  console.log(JSON.stringify({
    password: PASSWORD,
    logins: Object.fromEntries(["owner", "keeper", "mkt", "buyer", "staff"].map((s) => [s, `${TAG}_${s}`])),
    tokens: { owner: owner.token, keeper: keeper.token, marketer: marketer.token, buyer: buyer.token, staff: staff.token },
    ids: {
      company: company.id, pointA: pointA.id, pointB: pointB.id, pointPending: pointPending.id,
      case: kase.id, shelfA: shelfA.id, central: central.id, order: order.id, ad: ad.id,
      thread: thread.id, sale2: sale2.id, receiptToken,
      products: { tea: tea.slug, coffee: coffee.slug, lesson: lesson.slug },
      productIds: { tea: tea.id },
      buyerUserId: buyer.id,
    },
  }, null, 2));
  await prisma.$disconnect();
}

main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
