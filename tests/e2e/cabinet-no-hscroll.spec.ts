import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

/**
 * Телефон: ни один экран кабинета предприятия не должен быть шире окна.
 *
 * Просьба владельца дословно: «чтобы на мобильной версии он никуда не двигался ни
 * вправо, ни влево, только вверх-вниз». Проверяем это измерением, а не глазом —
 * `overflow-x: clip` на колонке лечит последствие, а тест ловит причину: таблицу,
 * длинное слово или сетку, которые вылезли за край.
 *
 * Тест заводит свою временную запись, предприятие и сеанс (экраны кабинета за
 * входом) и убирает их за собой. Без базы он честно падает, а не молча проходит.
 */

function dbUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  // Тесты запускаются без загрузчика .env — читаем его сами, как делают скрипты.
  // Путь от `process.cwd()`, а не от `import.meta.url`: последний заставляет
  // playwright собрать файл как модуль ES, и тогда клиент Prisma (CommonJS) падает.
  const env = readFileSync(join(process.cwd(), ".env"), "utf-8");
  const line = env.split("\n").find((l) => l.startsWith("DATABASE_URL="));
  if (!line) throw new Error("DATABASE_URL not found");
  return line.slice("DATABASE_URL=".length).trim().replace(/^"|"$/g, "");
}

const prisma = new PrismaClient({ datasources: { db: { url: dbUrl() } } });

/**
 * 280 px — не выдуманный узкий случай, а живой экран: iPhone 15 с текстовым
 * увеличением Safari («Aa») сужает эффективную ширину примерно до 262–280 px.
 * Ровно там владелец и увидел, как «одно на другое наезжает» (слайс BX).
 */
const WIDTHS = [280, 320, 390];

let userId = "";
let companyId = "";
let adId = "";
let supplyOrderId = "";
let channelOrderId = "";
let supplierId = "";
let warehouseId = "";
let productId = "";
let variantId = "";
let classProductId = "";
let pastClassSlotId = "";
let classSlotId: string | null = null;
let dealerCompanyId = "";
let sessionToken = "";
let giftToken = "";
let proThreadId = "";
let offerId = "";
let referralCode = "";
let proUserId = "";
let publicUsername = "";
let serviceId = "";
let contractId = "";
let selfEmployedOrderId = "";
let returnSaleId = "";
let returnRequestId = "";

test.beforeAll(async () => {
  const suffix = randomBytes(4).toString("hex");
  const user = await prisma.user.create({
    data: {
      username: `e2e_hscroll_${suffix}`,
      name: "E2E hscroll",
      // Почта и телефон нужны карточке ученика (слайс GZ): без них блок контактов это
      // одна строка, и мерить в нём нечего (находка CC).
      email: `e2e-hscroll-${suffix}@example.org`,
      phone: "+43 660 123 45 67",
    },
  });
  userId = user.id;
  publicUsername = user.username!;
  // Заполненный профиль: пустую страницу мерить бессмысленно (находка CC).
  await prisma.personProfile.create({
    data: {
      userId: user.id,
      bio: "Электрик с двадцатилетним стажем: щиты, освещение, умный дом и срочные вызовы.",
      city: "Прага",
      countryCode: "CZ",
      languages: ["ru", "cs", "en"],
      skills: ["Электрика", "Щиты и автоматика", "Освещение"],
      experience: [{ title: "Электрик", org: "ČEZ Distribuce a.s.", from: "2015", to: "2020", note: "Промышленные щиты." }],
      visibility: { bio: "PUBLIC", skills: "PUBLIC", name: "PUBLIC", city: "PUBLIC", experience: "PUBLIC" },
    },
  });
  const company = await prisma.company.create({
    data: {
      ownerUserId: user.id,
      legalName: `E2E hscroll s.r.o. ${suffix}`,
      displayName: "E2E hscroll",
      status: "APPROVED",
      city: "Praha",
      country: "Czechia",
      countryCode: "CZ",
      street: "Dlouhá",
      houseNumber: "1",
      postalCode: "11000",
      website: "https://example.org",
      email: "e2e@example.org",
      phone: "+420 000 000 000",
      description: "Временное предприятие проверки ширины экрана.",
    },
  });
  companyId = company.id;
  await prisma.companyMember.create({ data: { companyId: company.id, userId: user.id, role: "OWNER" } });
  // Студию мерили пустой — а значит не мерили вовсе: ни формы бумаг, ни
  // предпросмотра, ни полей места там нет, пока нет материала. Жалоба владельца
  // («во время правок поля ездят вправо-влево») пришла именно с правки.
  const ad = await prisma.companyAd.create({
    data: {
      companyId: company.id,
      kind: "PROMO",
      title: "Временный материал проверки ширины экрана",
      body: "Текст материала для проверки того, что поля не уезжают вбок.",
      language: "ru",
      mediaKind: "IMAGE",
      mediaUrl: `/uploads/ads/${company.id}/00000000000000000000000000000000.png`,
      // Два кадра (слайс CE): список кадров со стрелками «выше/ниже» и «убрать» —
      // самая широкая строка студии, и мерить её надо именно на узком экране.
      slides: [
        { kind: "IMAGE", url: `/uploads/ads/${company.id}/00000000000000000000000000000000.png` },
        { kind: "VIDEO", url: `/uploads/ads/${company.id}/11111111111111111111111111111111.mp4` },
      ],
      promoCode: "WIDTH-280",
      status: "DRAFT",
      placeName: "Место материала",
      placeAddress: "Dlouhá 12, Praha",
      placeLat: 50.0875,
      placeLon: 14.4213,
      action: "NONE",
    },
    select: { id: true },
  });
  adId = ad.id;
  await prisma.companyDocument.create({
    data: {
      companyId: company.id,
      adId: ad.id,
      kind: "other",
      kindCustom: "Разрешение",
      title: "Разрешение на размещение",
      linkUrl: "https://example.org/permit",
      publishedAt: new Date(),
    },
  });
  // Черновик паспорта (слайс DH): экран согласия на публикацию несёт две колонки
  // перечня полей, список похожих паспортов и список недостающего — самая плотная
  // страница раздела «Товары», и мерить её надо именно в этом состоянии.
  const product = await prisma.product.create({
    data: {
      slug: `e2e-hscroll-${suffix}`,
      kind: "GOODS",
      name: "Временный паспорт проверки ширины экрана",
      // Одежда, а не «прочее»: у неё в шаблоне две оси вариантов (слайс DT), и раздел
      // «Варианты» мерится в самом плотном своём виде — плитки осей и список.
      category: "clothing",
      language: "ru",
      description: "Паспорт для проверки того, что экран публикации не уезжает вбок.",
      // Ссылки бренда (слайс ET): пустой список мерить бессмысленно — строка адреса с
      // меткой сети и кнопкой «Убрать» и есть самое плотное место блока «Основное»
      // (находка CC про свёрнутую форму).
      brandWebsite: "https://brand.example",
      socials: [
        { network: "telegram", url: "https://t.me/brand_news_channel" },
        { network: "other", url: "https://brand.example/newsroom" },
      ] as never,
      // Размерная сетка (слайс FB): раздел с пустым списком мерить бессмысленно — самое
      // плотное его место это строка размера с пятью колонками стран и меркой.
      sizeChart: {
        measureLabel: "Обхват груди в самом широком месте",
        rows: [
          { label: "S", us: "6", eu: "36", uk: "8", jp: "9", cn: "160", measureCm: 92 },
          { label: "M", us: "8", eu: "38", uk: "10", jp: "11", cn: "165", measureCm: 96 },
        ],
      } as never,
      // Происхождение (слайс FE): раздел с пустыми списками мерить бессмысленно — самое
      // плотное его место это строка сырья в четыре поля и шаг цепочки с кнопками
      // «Переместить вверх» и «Удалить шаг» (находка CC).
      manufacturerName: "Textil Manufaktur Donaustadt GmbH",
      originCountry: "PT",
      materials: [
        { material: "Лён длинноволокнистый", country: "FR", supplier: "Lin Normandie SAS", note: "Урожай прошлого года" },
        { material: "Пуговицы из рога", country: "IT" },
      ] as never,
      supplyChain: [
        { stage: "raw", country: "FR", company: "Lin Normandie SAS" },
        { stage: "production", country: "PT", company: "Textil Manufaktur Donaustadt GmbH", note: "Крой и шитьё" },
        { stage: "qc", country: "AT" },
      ] as never,
      createdByCompanyId: company.id,
    },
    select: { id: true },
  });
  productId = product.id;
  // Вариант модели (слайс DT): на его странице стоит раздел «Это вариант» с полями
  // значений осей, а на странице модели — список вариантов с кнопками.
  const variant = await prisma.product.create({
    data: {
      slug: `e2e-hscroll-${suffix}-m`,
      kind: "GOODS",
      name: "Временный паспорт проверки ширины экрана · M · красный",
      category: "clothing",
      language: "ru",
      description: "",
      parentId: product.id,
      variantValues: [
        { key: "size", value: "M" },
        { key: "color", value: "красный" },
      ],
      createdByCompanyId: company.id,
      // Вариант **опубликован**: у черновика в списке одна кнопка, а у живого две
      // («Редактировать» и «Открыть») — и именно в этом виде строка уезжала вбок на
      // 280 px (живой замер слайса ET). Чего тест не видел, то он и не ловил.
      publishedAt: new Date(),
      publishConsentVersion: "wpp-1",
    },
    select: { id: true },
  });
  variantId = variant.id;
  // Предложение со странами продаж и условиями одной из них (слайс EI): без
  // предложения раздела «Условия по странам» на странице нет вовсе, то есть
  // мерили бы пустое место (та же ошибка, что студия без материала выше).
  const offer = await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: product.id,
      price: 20,
      currency: "EUR",
      unit: "pcs",
      taxPercent: 21,
      cashbackPercent: 3,
      sellCountries: ["AT", "DE", "GB"],
      sellChannels: ["ONLINE"],
    },
    select: { id: true },
  });
  await prisma.offerCountryTerms.create({
    data: {
      offerId: offer.id,
      country: "DE",
      price: 22.5,
      currency: "EUR",
      taxPercent: 19,
      cashbackPercent: 5,
      deliveryDays: 3,
      deliveryNote: "DHL, Hermes",
      returnDays: 30,
      returnPolicy: "Возврат в течение тридцати дней без объяснения причин",
    },
  });
  // Оптовый прайс и торг об особой цене (слайс EQ): у строк длинные подписи уровня, а у
  // карточки торга — обоснование словами; свёрнутую форму мерить бессмысленно (находка CC),
  // поэтому в посеве лежат уже заведённые строки и живой торг.
  const buyerCo = await prisma.company.create({
    data: {
      ownerUserId: user.id,
      legalName: `E2E hscroll dealer s.r.o. ${suffix}`,
      displayName: "E2E hscroll дилер",
      status: "APPROVED",
      city: "Praha",
      countryCode: "CZ",
    },
  });
  dealerCompanyId = buyerCo.id;
  await prisma.productOffer.create({
    data: { companyId: buyerCo.id, productId: product.id, price: 25, currency: "EUR", unit: "pcs", status: "ACTIVE" },
  });
  // Заявка о цене (слайс ER): страницу торга мерим с живой строкой — пустой список
  // мерить бессмысленно, там нет ни раундов, ни формы хода (находка CC «мерили
  // пустую студию»).
  await prisma.priceRequest.create({
    data: {
      kind: "RETAIL",
      productId: product.id,
      offerId: offer.id,
      buyerUserId: user.id,
      ownerCompanyId: company.id,
      qty: 50,
      countries: [],
      lastSide: "BUYER",
      createdById: user.id,
      rounds: {
        create: {
          side: "BUYER",
          price: 8,
          currency: "EUR",
          qty: 50,
          note: "Берём 50 упаковок для офиса и просим цену ниже витринной.",
          authorId: user.id,
        },
      },
    },
  });
  await prisma.offerPriceTier.createMany({
    data: [
      { offerId: offer.id, minQty: 10, price: 18 },
      { offerId: offer.id, minQty: 100, discountPercent: 20 },
    ],
  });
  await prisma.productOffer.update({
    where: { id: offer.id },
    data: { priceMode: "MIXED", negotiateFromQty: 50, negotiateMinPrice: 7, negotiateReplyHours: 24 },
  });

  await prisma.wholesalePrice.createMany({
    data: [
      { productId: product.id, ownerCompanyId: company.id, scope: "ALL", price: 60, currency: "EUR", unit: "pcs", note: "Базовая оптовая цена при любом объёме" },
      { productId: product.id, ownerCompanyId: company.id, scope: "ALL", country: "CH", price: 65, currency: "EUR", unit: "pcs", validFrom: new Date("2026-12-01"), validTo: new Date("2027-12-31"), note: "Швейцария: отдельная цена из-за сертификации" },
      { productId: product.id, ownerCompanyId: company.id, scope: "DEALERS", discountPercent: 5, unit: "pcs", note: "Авторизованным дилерам" },
      { productId: product.id, ownerCompanyId: company.id, scope: "COMPANY", buyerCompanyId: buyerCo.id, minQty: 500, price: 52, currency: "EUR", unit: "pcs", validTo: new Date("2027-06-30") },
    ],
  });
  await prisma.product.update({ where: { id: product.id }, data: { rrpPrice: 120, rrpCurrency: "EUR" } });

  // Подтверждения экспертов (слайс FD): мерим обе стороны — раздел стюарда с живыми
  // строками и очередь эксперта с открытой формой подписи. Для этого предприятие само
  // носит признак эксперта и просит подтверждение у соседа, а сосед — у него: пустой
  // раздел мерить бессмысленно (находка CC).
  // Фирменный QR (слайс HD): настройка живая, иначе экран мерится без подписи под кодом
  // и без кнопки снятия — пустой раздел мерить бессмысленно (находка CC).
  await prisma.company.update({
    where: { id: company.id },
    data: {
      qrColor: "#1a2b6d",
      qrCornerColor: "#8a1f1f",
      qrLogoSource: "company",
      qrLogoSize: "medium",
      qrCaption: "Сканируй в Trientes и забирай кэшбэк",
    },
  });
  await prisma.company.updateMany({
    where: { id: { in: [company.id, buyerCo.id] } },
    data: {
      kybStatus: "APPROVED",
      expertKind: "LAB",
      expertScope: "пищевая безопасность и маркировка, аккредитация ÖAS 0123",
      expertSince: new Date("2026-06-01"),
    },
  });
  await prisma.productAttestation.create({
    data: {
      productId: product.id,
      block: "documents",
      expertCompanyId: buyerCo.id,
      requestedByCompanyId: company.id,
      requestedById: user.id,
      note: "Просим подтвердить декларацию и состав по заключению лаборатории.",
      status: "ISSUED",
      scope: "Состав и маркировка сверены с заключением 2026/4471-TR.",
      docNumber: "2026/4471-TR",
      docUrl: "https://trientes.org/ru/for-projects",
      issuedAt: new Date("2026-12-01"),
      expiresAt: new Date("2027-06-30"),
      snapshotHash: "неактуальный хэш — строка нарочно устарела",
    },
  });
  await prisma.productAttestation.create({
    data: {
      productId: product.id,
      block: "attributes",
      expertCompanyId: company.id,
      requestedByCompanyId: buyerCo.id,
      requestedById: user.id,
      note: "Просим подтвердить вес и модель по заключению испытательной лаборатории.",
    },
  });
  // Рабочее пространство паспорта (слайс FF): заметка на блоке с длинным неразрывным
  // словом и закрытая заметка — свёрнутый раздел мерить бессмысленно (находка CC).
  await prisma.productNote.create({
    data: {
      productId: product.id,
      block: "documents",
      companyId: company.id,
      authorUserId: user.id,
      body: "В декларации стоит состав прошлой партии: Lebensmittelkennzeichnungsverordnung-Anlage-4.",
      mentions: [],
    },
  });
  await prisma.productNote.create({
    data: {
      productId: product.id,
      block: "attributes",
      companyId: company.id,
      authorUserId: user.id,
      body: "Вес на упаковке не сходится с характеристиками.",
      mentions: [],
      resolvedAt: new Date("2026-12-08"),
      resolvedById: user.id,
    },
  });
  await prisma.priceRequest.create({
    data: {
      productId: product.id,
      buyerCompanyId: buyerCo.id,
      ownerCompanyId: company.id,
      qty: 2000,
      countries: ["CZ", "DE"],
      validTo: new Date("2027-06-30"),
      lastSide: "OWNER",
      rounds: {
        create: [
          { side: "BUYER", price: 40, currency: "EUR", qty: 2000, note: "Берём две тысячи штук на годовую программу и просим сорок евро за штуку." },
          { side: "OWNER", price: 46, currency: "EUR", qty: 2000, note: "Можем дать сорок шесть евро при двух тысячах штук до конца июня." },
        ],
      },
    },
  });

  // Поставки (слайс EV): поставщик, правило со сроком поставки и кратностью, назначенный
  // ответственный, лимит утверждения и черновик автозаказа с причинами, поправкой и
  // просьбой об утверждении. Пустой раздел мерить бессмысленно — находка CC.
  const supplier = await prisma.supplier.create({
    data: { companyId: company.id, name: "Поставщик с длинным названием для узкого экрана" },
  });
  const warehouse = await prisma.warehouse.create({
    data: { companyId: company.id, kind: "WHOLESALE", name: "Центральный склад", countryCode: "AT" },
  });
  warehouseId = warehouse.id;
  supplierId = supplier.id;
  // Партии (слайс EY): длинный код и срок годности — новые строки раздела складов, и
  // мерить их надо на заполненном складе, а не на пустом (находка CC).
  const lot = await prisma.productLot.create({
    data: {
      companyId: company.id,
      productId: product.id,
      code: "ПАРТИЯ-2026-11-ДЛИННЫЙ-КОД",
      expiresAt: new Date(Date.now() + 5 * 86_400_000),
      // Себестоимость партии (слайс HI): от неё на странице склада появляются строка
      // «остаток по себестоимости» и приписка у партии — их и надо мерить (находка CC).
      unitCost: 6.5,
      costCurrency: "EUR",
    },
  });
  await prisma.stockBalance.create({
    data: {
      warehouseId: warehouse.id,
      productId: product.id,
      lotId: lot.id,
      lotKey: lot.id,
      expiresAt: new Date(Date.now() + 5 * 86_400_000),
      qty: 7,
    },
  });
  // Бухгалтерия (слайс HJ): журнал проводок считается по фактам, и пустой журнал мерить
  // бессмысленно (находка CC). Движение склада даёт документ с проводкой, крипто-операция —
  // строку с длинной подписью, валюта учёта — итоги по счетам.
  await prisma.stockMovement.create({
    data: {
      companyId: company.id,
      productId: product.id,
      kind: "RECEIPT",
      status: "DONE",
      qty: 7,
      toWarehouseId: warehouse.id,
      lotId: lot.id,
      createdById: user.id,
    },
  });
  await prisma.companyCryptoOperation.create({
    data: {
      companyId: company.id,
      kind: "CONVERSION",
      coin: "BTC",
      amount: 0.015,
      rate: 90000,
      currency: "EUR",
      fiatAmount: 1350,
      happenedAt: new Date(),
      createdById: user.id,
      note: "Обмен монеты на бирже — длинная заметка для проверки ширины строки документа.",
    },
  });
  await prisma.company.update({ where: { id: company.id }, data: { accountingCurrency: "EUR" } });
  // Закрытый месяц (слайс HO): без него в разделе видна только форма, а мерить надо и
  // карточку закрытия с примечанием и кнопкой «Открыть месяц обратно» (находка CC).
  {
    const now = new Date();
    const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth()).padStart(2, "0")}`;
    await prisma.accountingPeriodClose.create({
      data: {
        companyId: company.id,
        month: month.endsWith("-00") ? `${now.getUTCFullYear() - 1}-12` : month,
        closedById: user.id,
        currency: "EUR",
        note: "Сверено с банковской выпиской и подтверждено налоговым консультантом предприятия.",
        snapshot: { currency: "EUR", accounts: [{ account: "REVENUE", debit: 0, credit: 1200 }], docs: 4 },
      },
    });
  }
  await prisma.reorderRule.create({
    data: {
      companyId: company.id,
      warehouseId: warehouse.id,
      productId: product.id,
      supplierId: supplier.id,
      minQty: 10,
      targetQty: 50,
      leadTimeDays: 14,
      packSize: 12,
    },
  });
  await prisma.supplyResponsible.create({
    data: { companyId: company.id, scope: "CATEGORY", scopeKey: "food", userId: user.id },
  });
  await prisma.company.update({
    where: { id: company.id },
    data: { supplyApprovalLimit: 100, supplyApprovalCurrency: "EUR" },
  });
  const order = await prisma.supplyOrder.create({
    data: {
      companyId: company.id,
      supplierId: supplier.id,
      warehouseId: warehouse.id,
      status: "DRAFT",
      currency: "EUR",
      autoDrafted: true,
      assigneeId: user.id,
      approvalRequestedAt: new Date(),
      approvalRequestedById: user.id,
      lines: {
        create: [
          {
            productId: product.id,
            qty: 48,
            unit: "pcs",
            autoReason: [
              { code: "below_point", qty: 4 },
              { code: "lead_time", days: 14, qty: 28 },
              { code: "pack", qty: 12 },
            ] as never,
            suggestedQty: 96,
            suggestReason: [{ code: "trend_up", pct: 300 }] as never,
          },
        ],
      },
    },
  });
  supplyOrderId = order.id;

  // Слайс EW: заказ производителю через паспорт — с предложением поставщика по строкам и
  // репликой в переписке. Свёрнутый блок мерить бессмысленно (находка CC), поэтому и
  // предложение, и реплика заводятся посевом.
  const channelOrder = await prisma.supplyOrder.create({
    data: {
      companyId: company.id,
      supplierId: supplier.id,
      warehouseId: warehouse.id,
      status: "SENT",
      currency: "EUR",
      sentAt: new Date(),
      changesProposedAt: new Date(),
      lines: {
        create: [
          {
            productId: product.id,
            qty: 120,
            unit: "pcs",
            price: 5.4,
            supplierQty: 100,
            supplierNote: "осталась одна партия, больше сотни сейчас не отгрузим",
          },
        ],
      },
      messages: {
        create: [
          {
            side: "SUPPLIER",
            body: "Больше сотни сейчас нет — привезём остальное после двадцать второго декабря.",
          },
        ],
      },
    },
  });
  channelOrderId = channelOrder.id;

  // Личный приём платежей (слайс IA): у подключённой ссылки на экране появляются QR и
  // код виджета в <pre> — самое плотное место страницы. Номер придуман: прогон меряет
  // ширину, а не разговор со службой.
  await prisma.personalPayLink.create({
    data: {
      userId: user.id,
      linkId: "pl_8f2b19ac4de",
      merchantId: "m_e2ehscroll",
      merchantName: "Временный магазин проверки ширины экрана",
      title: "Оплата",
      unit: "usd",
      checkedAt: new Date(),
    },
  });

  sessionToken = randomBytes(24).toString("hex");
  await prisma.session.create({
    data: { sessionToken, userId: user.id, expires: new Date(Date.now() + 3600_000) },
  });

  // Своя запись покупателя (слайс FI): «что взять с собой», кнопки календаря и форма
  // «Спросить студию» живут на `/ru/cabinet/classes`, и пустой список мерить
  // бессмысленно — самое плотное место там это длинное слово в «что взять» рядом с
  // четырьмя кнопками действий (находка CC про свёрнутую форму).
  const classProduct = await prisma.product.create({
    data: {
      slug: `e2e-hscroll-class-${suffix}`,
      kind: "CLASS",
      name: "Временное занятие проверки ширины экрана",
      category: "services",
      language: "ru",
      description: "Паспорт занятия для проверки кабинета клиента.",
      createdByCompanyId: companyId,
      publishedAt: new Date(),
      publishedById: userId,
      publishConsentVersion: "wpp-1",
      attributes: [{ key: "bringWith", value: "Коврик-полотенце-бутылка-воды-и-непрерывное-слово-подольше" }] as never,
    },
  });
  classProductId = classProduct.id;
  const classOffer = await prisma.productOffer.create({
    data: {
      companyId,
      productId: classProduct.id,
      price: 18,
      currency: "EUR",
      unit: "place",
      status: "ACTIVE",
      cancelCutoffHours: 24,
      cancelPolicy: "Отмена позже чем за сутки — занятие считается проведённым.",
    },
  });
  const classSlot = await prisma.classSlot.create({
    data: {
      offerId: classOffer.id,
      companyId,
      productId: classProduct.id,
      startsAt: new Date(Date.now() + 3 * 864e5),
      endsAt: new Date(Date.now() + 3 * 864e5 + 75 * 60_000),
      timezone: "Europe/Prague",
      capacity: 8,
      online: true,
      createdById: userId,
      // Рабочий лист (слайс FL) мерится только у занятия, которое человек ведёт сам:
      // иначе кнопки «написать ученику» на странице нет вовсе (правило BI).
      instructorUserId: userId,
    },
  });
  classSlotId = classSlot.id;
  const liveBooking = await prisma.classBooking.create({
    data: {
      slotId: classSlot.id,
      userId,
      ticketHash: randomBytes(32).toString("hex"),
      status: "BOOKED",
      // Согласие на имя (слайс FL): с ним в строке стоят имя, `@логин` и подпись о
      // согласии разом — самое плотное место рабочего листа.
      nameSharedAt: new Date(),
      // Ждущая оплата (слайс FZ): с ней в строке появляются полоса состояния и кнопка
      // «Принять наличные · 18 EUR» — пустое состояние мерить бессмысленно (находка CC).
      payMethod: "CASH",
      payAmount: 18,
      payCurrency: "EUR",
    },
    select: { id: true },
  });

  // Живой подарок этой записи (слайс HR): с ним в строке встают состояние «Подарок
  // отправлен», адресат с датой и красная кнопка отзыва, а на странице подарка — длинное
  // пожелание и сам предмет. Пустое состояние мерить бессмысленно (находка CC).
  giftToken = randomBytes(24).toString("base64url");
  await prisma.gift.create({
    data: {
      kind: "CLASS_BOOKING",
      bookingId: liveBooking.id,
      giverUserId: userId,
      recipientEmail: "ochen-dlinnyj-adres-poluchatelya@primer-dlinnogo-domena.example",
      message: "Поздравляю и желаю хорошего занятия оченьдлинноесловобезпробеловдлязамерашириныэкрана",
      tokenHash: createHash("sha256").update(giftToken).digest("hex"),
      expiresAt: new Date(Date.now() + 7 * 24 * 3600_000),
    },
  });
  // Похвала за прошедшее занятие (слайс HQ): её блок есть и в рабочем листе, и в кабинете
  // ученика, а пустой блок мерить бессмысленно (находка CC). Занятие **прошедшее** —
  // хвалить можно только за посещённое, и состояние должно быть достижимым действием.
  const pastSlot = await prisma.classSlot.create({
    data: {
      offerId: classOffer.id,
      companyId,
      productId: classProduct.id,
      startsAt: new Date(Date.now() - 3 * 864e5),
      endsAt: new Date(Date.now() - 3 * 864e5 + 75 * 60_000),
      timezone: "Europe/Prague",
      capacity: 8,
      online: true,
      createdById: userId,
      instructorUserId: userId,
    },
  });
  pastClassSlotId = pastSlot.id;
  const pastBooking = await prisma.classBooking.create({
    data: {
      slotId: pastSlot.id,
      userId,
      ticketHash: randomBytes(32).toString("hex"),
      status: "ATTENDED",
      markedAt: new Date(Date.now() - 3 * 864e5 + 60 * 60_000),
      markedById: userId,
      nameSharedAt: new Date(),
      praisedAt: new Date(),
      praiseById: userId,
      praiseNote: "Отличная-работа-в-скрутках-и-непрерывное-слово-подольше-для-переноса",
      // Благодарность считается уже отправленной: прогон не должен слать вести из e2e.
      thanksSentAt: new Date(),
      praiseNotifiedAt: new Date(),
    },
    select: { id: true },
  });

  // Открытые контакты (слайс GZ): с ними в карточке ученика стоят номер, адрес почты и
  // две кнопки связи — самое плотное место нового листа (находка CC).
  await prisma.studentContactShare.create({
    data: { companyId, studentUserId: userId, sharedAt: new Date() },
  });
  // Живая заметка: пустой раздел мерить бессмысленно (находка CC), а длинное
  // неразрывное слово — ровно то, что уезжает вбок.
  await prisma.classStudentNote.create({
    data: {
      companyId,
      studentUserId: userId,
      authorUserId: userId,
      body: "Колено-левое-травма-2024-скрутки-только-с-опорой-и-непрерывное-слово-подольше",
    },
  });
  // Отзыв с оценкой преподавателя (слайс FJ): раздел «Преподаватели» в кабинете студии
  // есть только при живой оценке, а пустой раздел мерить бессмысленно (находка CC).
  await prisma.productReview.create({
    data: {
      productId: classProduct.id,
      companyId,
      userId,
      stars: 5,
      body: "Отзыв живого прогона ширины с непрерывным-словом-подлиннее-для-проверки-переноса.",
      proof: "BOOKING",
      instructorStars: 4,
      instructorUserId: userId,
    },
  });

  // Чек с живой заявкой на возврат (слайс HN): у заявки в строке стоят причина, состояние
  // и срок ответа, а на странице — сетка фактов, фото и пять плиток ответа. Пустой раздел
  // мерить бессмысленно (находка CC).
  const returnSale = await prisma.sale.create({
    data: {
      companyId,
      number: 90001,
      warehouseId,
      currency: "EUR",
      listTotal: 40,
      total: 40,
      cashbackTotal: 0,
      taxTotal: 0,
      payment: "CASH",
      status: "COMPLETED",
      buyerUserId: userId,
      buyerClaimedAt: new Date(),
      createdById: userId,
      lines: {
        create: [
          {
            productId,
            name: "Товар проверки ширины с непрерывным-словом-подлиннее",
            unit: "pcs",
            qty: 1,
            listPrice: 40,
            price: 40,
            cashbackAmount: 0,
          },
        ],
      },
    },
  });
  returnSaleId = returnSale.id;
  const returnRequest = await prisma.returnRequest.create({
    data: {
      saleId: returnSale.id,
      companyId,
      buyerUserId: userId,
      reason: "DEFECT",
      comment: "Не-включается-совсем-и-непрерывное-слово-подлиннее-для-проверки-переноса",
      requestedAt: new Date(),
      respondBy: new Date(Date.now() + 2 * 864e5),
    },
  });
  returnRequestId = returnRequest.id;

  // Профиль специалиста с направлением (слайс GF): пустой список мерить
  // бессмысленно (находка CC), а самая плотная сетка кабинета — форма
  // направления: плитки профессий, зона и неделя семь на три.
  await prisma.specialistProfile.create({
    data: {
      userId,
      enabled: true,
      headline: "Электрика, освещение и щиты",
      timezone: "Europe/Prague",
      skills: [],
      radiusKm: 5,
    },
  });
  const service = await prisma.specialistService.create({
    data: {
      userId,
      skill: "electrician",
      title: "Электрика в квартире и срочные-вызовы-непрерывным-словом-подлиннее",
      about: "Щиты, розетки, освещение, умный дом. Приезжаю со своим инструментом.",
      priceText: "от 45 EUR, выезд 15 EUR",
      onsite: true,
      zoneLat: 50.0874,
      zoneLon: 14.4213,
      zoneLabel: "Староместская площадь и непрерывное-слово-подлиннее-для-переноса",
      radiusKm: 8,
      availability: {
        mon: [false, true, true],
        tue: [false, true, true],
        wed: [false, true, true],
        thu: [false, true, true],
        fri: [false, true, true],
        sat: [false, false, false],
        sun: [false, false, false],
      } as never,
      status: "ACTIVE",
      asSelf: true,
      companyIds: [],
    },
    select: { id: true },
  });
  serviceId = service.id;

  // Разговор с вложениями (слайс FP): пустую нитку мерить бессмысленно (находка CC),
  // а самое плотное место там — строка документа с длинным именем рядом с размером и
  // блок точки на карте.
  const other = await prisma.user.create({
    data: { username: `e2e_hscroll_pro_${suffix}`, name: "E2E hscroll мастер" },
  });
  proUserId = other.id;
  const thread = await prisma.specialistThread.create({
    data: {
      specialistUserId: other.id,
      customerUserId: userId,
      messages: {
        create: [
          {
            side: "CUSTOMER",
            authorUserId: userId,
            body: "Вложение с длинным именем файла для проверки переноса.",
            attachments: [
              {
                name: `${"a".repeat(24)}.pdf`,
                filename: "Смета-на-замену-стояка-и-подводки-горячей-воды-2026-12-11-подробная.pdf",
                size: 220_000,
                mime: "application/pdf",
                at: new Date().toISOString(),
              },
            ] as never,
          },
          {
            side: "SPECIALIST",
            authorUserId: other.id,
            body: "",
            geoLat: 50.0874,
            geoLon: 14.4213,
            geoLabel: "Угол дома, вход со двора — там, где непрерывное-слово-подлиннее",
          },
        ],
      },
    },
    select: { id: true },
  });
  proThreadId = thread.id;

  // Домашнее задание (слайс HS): его блок есть в рабочем листе, в нитке и строкой в
  // кабинете ученика, и пустое состояние мерить бессмысленно (находка CC). Длинное
  // неразрывное слово — ровно то, что уезжает вбок.
  const homework = await prisma.classHomework.create({
    data: {
      slotId: pastSlot.id,
      companyId,
      authorUserId: userId,
      body: "Повторяйте дыхание по десять минут и непрерывное-слово-подлиннее-для-переноса-строки",
      linkUrl: "https://example.org/очень-длинный-адрес-материала-для-проверки-переноса-строки",
      toGroup: true,
    },
    select: { id: true },
  });
  const homeworkMessage = await prisma.specialistMessage.create({
    data: {
      threadId: thread.id,
      side: "SPECIALIST",
      authorUserId: other.id,
      body: "Повторяйте дыхание по десять минут и непрерывное-слово-подлиннее-для-переноса-строки",
      classSlotId: pastSlot.id,
    },
    select: { id: true },
  });
  await prisma.classHomeworkTask.create({
    data: {
      homeworkId: homework.id,
      studentUserId: userId,
      bookingId: pastBooking.id,
      messageId: homeworkMessage.id,
    },
  });

  // Общий поток (слайс GH): пустую ленту мерить бессмысленно (находка CC) —
  // самое плотное тут строка с меткой предприятия, длинным телом без пробелов и
  // пометкой о молчании каналов.
  await prisma.userNotification.createMany({
    data: [
      {
        userId,
        source: "company",
        companyId,
        title: "Задача: пополнить полку непрерывное-слово-подлиннее-для-переноса",
        body: "Срок сегодня. Непрерывное-слово-подлиннее-для-переноса-и-ещё-длиннее",
        url: `https://trientes.org/ru/cabinet/companies/${companyId}/tasks`,
        channels: ["telegram"],
        deliveredAt: new Date(),
      },
      {
        userId,
        source: "promos",
        title: "Скидка недели в магазине с очень длинным названием",
        body: "Непрерывное-слово-подлиннее-для-переноса",
        heldReason: "quiet_hours",
      },
    ],
  });

  // Обращение в поддержку (слайс GY): пустой раздел мерить бессмысленно (находка CC) —
  // самое плотное тут строка обращения с длинным неразрывным словом, плитки тем и
  // форма с голосовым вводом.
  await prisma.supportTicket.create({
    data: {
      userId,
      topic: "ORDER",
      locale: "ru",
      body: "Заказ не пришёл: непрерывное-слово-подлиннее-для-переноса-и-ещё-длиннее",
    },
  });

  // Предложение компании специалисту (слайс GG): пустой раздел мерить
  // бессмысленно (находка CC) — самое плотное тут строка с длинным именем
  // предприятия, реплика и открытое резюме.
  await prisma.specialistProfile.update({
    where: { userId },
    data: {
      openToOffers: true,
      offerKinds: ["gig", "part"],
      offerCountries: ["AT", "CZ"],
      offerCities: ["Вена", "непрерывное-слово-подлиннее-для-переноса"],
    },
  });
  const hiringOffer = await prisma.companyOffer.create({
    data: {
      companyId,
      specialistUserId: userId,
      kind: "JOB",
      status: "SENT",
      message: "Ищем электрика на объект, работа на три недели, оплата по договорённости.",
      sentById: userId,
      cvScope: "FULL",
      cvSentAt: new Date(),
      messages: {
        create: [
          {
            side: "PERSON",
            authorUserId: userId,
            body: "Здравствуйте! Расскажите подробнее про объект и сроки.",
          },
        ],
      },
    },
    select: { id: true },
  });
  offerId = hiringOffer.id;

  // Рекомендации (слайс GI): раздел «Мои рекомендации» и страница ссылки. Мерить их
  // пустыми бессмысленно — у пустого раздела одна строка (находка CC), поэтому в посеве
  // живая ссылка с длинным именем товара и закреплённым покупателем.
  const referral = await prisma.referralLink.create({
    data: {
      code: `e2e${Date.now().toString(36)}`.slice(0, 10),
      recommenderUserId: userId,
      productId,
      companyId,
      rewardPercent: "7.50",
      expiresAt: new Date(Date.now() + 20 * 3_600_000),
      claimedByUserId: proUserId,
      claimedAt: new Date(),
    },
    select: { code: true },
  });
  referralCode = referral.code;

  // Трудовой договор с заявлением об увольнении (слайс HK): карточка условий, подписи и
  // строка заявления с комментарием — пустой раздел мерить бессмысленно (находка CC).
  const contract = await prisma.employmentContract.create({
    data: {
      companyId,
      userId: proUserId,
      number: 1,
      state: "ACTIVE",
      kind: "EMPLOYMENT",
      position: "Старший бариста кофейни на Староместской площади",
      role: "EDITOR",
      rateAmount: "2400.00",
      rateCurrency: "EUR",
      rateUnit: "MONTH",
      hoursPerWeek: 38,
      scheduleNote: "пн–пт, 9:00–17:00, два выходных подряд",
      startDate: new Date("2026-02-01"),
      probationUntil: new Date("2026-05-01"),
      noticeDays: 30,
      terms: "Расторжение по соглашению сторон или с предупреждением за тридцать календарных дней.",
      language: "ru",
      country: "AT",
      signedByPersonAt: new Date("2026-01-20"),
      signedByCompanyAt: new Date("2026-01-21"),
      signedByCompanyId: userId,
      lastDay: new Date("2027-01-20"),
    },
    select: { id: true },
  });
  contractId = contract.id;
  await prisma.employmentTermination.create({
    data: {
      contractId: contract.id,
      initiator: "PERSON",
      reasonKey: "relocation",
      comment: "Переезжаю в другую страну, предупреждаю заранее — передам дела сменщику.",
      requestedLastDay: new Date("2027-01-20"),
      submittedById: proUserId,
    },
  });
  // Отметка рабочего времени с длинным неразрывным примечанием (слайс HL): пустой табель
  // мерить бессмысленно — на экране была бы одна строка (находка CC).
  const today = new Date();
  const day = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, "0")}-01`;
  await prisma.workEntry.create({
    data: {
      companyId,
      userId: proUserId,
      day,
      minutes: 495,
      note: "подмена-на-стойке-вместо-заболевшего-сменщика",
      authorId: userId,
    },
  });

  // Личная бухгалтерия самозанятого (слайс HM): пустой раздел мерить бессмысленно
  // (находка CC) — заводим заказ с подписанной сметой и актом, выставленный чек с
  // криптой и расход с длинным неразрывным примечанием.
  const seThread = await prisma.specialistThread.create({
    data: { specialistUserId: userId, customerUserId: other.id },
    select: { id: true },
  });
  const seOrder = await prisma.serviceOrder.create({
    data: {
      number: 901,
      specialistUserId: userId,
      customerUserId: other.id,
      threadId: seThread.id,
      title: "Замена-щитка-в-квартире-на-первом-этаже",
      status: "DONE",
      address: "Wien, Fleischmarkt 16/25a",
      acceptedAt: new Date(),
      actIssuedAt: new Date(),
      actNotes: "Работа сдана",
      actSignedAt: new Date(),
      quotes: {
        create: [
          {
            version: 1,
            currency: "EUR",
            lines: [{ name: "Замена автоматов", qty: 2, unit: "pcs", price: 45, sum: 90 }],
            total: 90,
            signedAt: new Date(),
          },
        ],
      },
    },
    select: { id: true },
  });
  selfEmployedOrderId = seOrder.id;
  const seAccount = await prisma.selfEmployedAccount.create({
    data: {
      userId,
      currency: "EUR",
      countryCode: "AT",
      taxNumber: "ATU00000000",
      taxRegime: "VAT",
      taxPercent: 20,
      requisites: "Wien, Fleischmarkt 16/25a",
      payoutCoin: "BTC",
      payoutAddress: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq",
      receiptSeq: 1,
    },
    select: { id: true },
  });
  await prisma.selfEmployedDoc.create({
    data: {
      accountId: seAccount.id,
      orderId: seOrder.id,
      kind: "RECEIPT",
      number: 1,
      currency: "EUR",
      lines: [{ name: "Замена автоматов", qty: 2, unit: "pcs", price: 45, sum: 90 }],
      total: 90,
      taxPercent: 20,
      taxTotal: 15,
      payMethod: "CRYPTO",
      payCoin: "BTC",
      payAmount: 0.001,
      payRate: 91000,
      payTxHash: "0x9f2c1a77d4b6e3f0a1c8d5b2e7f4a9c6d3b0e7f4a1c8d5b2e7f4a9c6d3b0e7f4",
    },
  });
  await prisma.selfEmployedExpense.create({
    data: {
      accountId: seAccount.id,
      orderId: seOrder.id,
      day: day,
      category: "fuel",
      amount: 42.5,
      currency: "EUR",
      note: "бензин-до-объекта-и-обратно-через-весь-город",
    },
  });
});

test.afterAll(async () => {
  // Паспорт каскадом не уходит: он переживает предприятие, которое его завело
  // (`SET NULL`, правило BB) — убираем руками.
  if (supplyOrderId) await prisma.supplyOrder.delete({ where: { id: supplyOrderId } }).catch(() => {});
  if (channelOrderId) await prisma.supplyOrder.delete({ where: { id: channelOrderId } }).catch(() => {});
  if (warehouseId) await prisma.reorderRule.deleteMany({ where: { warehouseId } }).catch(() => {});
  if (warehouseId) await prisma.stockBalance.deleteMany({ where: { warehouseId } }).catch(() => {});
  await prisma.productLot.deleteMany({ where: { code: { startsWith: "ПАРТИЯ-2026-11" } } }).catch(() => {});
  if (supplierId) await prisma.supplier.delete({ where: { id: supplierId } }).catch(() => {});
  if (warehouseId) await prisma.warehouse.delete({ where: { id: warehouseId } }).catch(() => {});
  if (variantId) await prisma.product.delete({ where: { id: variantId } }).catch(() => {});
  // Паспорт занятия переживает предприятие по тому же правилу BB — убираем руками
  // (записи и слоты уходят каскадом за предприятием).
  if (classProductId) await prisma.productReview.deleteMany({ where: { productId: classProductId } }).catch(() => {});
  if (classProductId) await prisma.product.delete({ where: { id: classProductId } }).catch(() => {});
  if (productId) await prisma.product.delete({ where: { id: productId } }).catch(() => {});
  if (selfEmployedOrderId) await prisma.serviceOrder.delete({ where: { id: selfEmployedOrderId } }).catch(() => {});
  if (proUserId) await prisma.user.delete({ where: { id: proUserId } }).catch(() => {});
  // Каскад уберёт предприятие, членство и сеанс вместе с записью.
  if (dealerCompanyId) await prisma.company.delete({ where: { id: dealerCompanyId } }).catch(() => {});
  if (userId) await prisma.user.delete({ where: { id: userId } }).catch(() => {});
  await prisma.$disconnect();
});

test("экраны кабинета предприятия не ездят по горизонтали на 280, 320 и 390 px", async ({ page, context, baseURL }) => {
  // Два десятка адресов на три ширины — больше шестидесяти переходов: общий тридцатисекундный
  // срок набора для этого прогона мал, и падение по сроку выглядело бы как
  // переполнение, которого нет.
  test.setTimeout(240_000);
  const base = `/ru/cabinet/companies/${companyId}`;
  const paths = [
    "/ru/cabinet",
    // Публичная витрина предприятия: её открывают из подписок, и жалоба
    // владельца была именно про неё (слайс BX).
    `/ru/companies/${companyId}`,
    // Профиль с разделом «Выгрузка данных и удаление» (слайс FG): два перечня рядом,
    // блок препятствий со ссылкой на предприятие и красная кнопка во всю ширину.
    "/ru/cabinet/profile",
    "/ru/cabinet/subscriptions",
    // Экраны, которые владелец обходит с телефона сам (живой лог 19 декабря), а
    // мерили мы их до сих пор только глазом. Три первых — формы, и они же
    // оказались шире окна: палитра разделов на 320 px, пилюли интересов и сетка
    // создания оповещения на 280 px.
    "/ru/cabinet/appearance",
    "/ru/cabinet/interests",
    "/ru/cabinet/life",
    "/ru/cabinet/alerts",
    // Личный приём платежей (слайс IA): блок кошелька, три шага, а у подключённой
    // ссылки — QR и код виджета в <pre>. Пустой экран мерить бессмысленно (находка CC),
    // поэтому посев заводит живую строку ссылки.
    "/ru/cabinet/payments",
    "/ru/cabinet/loyalty",
    "/ru/cabinet/coins",
    "/ru/cabinet/exchanges",
    "/ru/cabinet/passes",
    "/ru/cabinet/price-requests",
    "/ru/cabinet/messages",
    "/ru/cabinet/cases",
    // Поддержка (слайс GY): плитки тем в две колонки, выбор предприятия, поле текста
    // и голосовой ввод — вместе с живым обращением это самая плотная форма раздела.
    "/ru/cabinet/support",
    // Общий поток (слайс GH): полоса отбора по источникам и строки с меткой
    // предприятия — самая длинная шапка строки в личном кабинете.
    "/ru/cabinet/notifications",
    // Публичная страница человека (слайс GD).
    `/ru/u/${publicUsername}`,
    // Справка «ℹ Что это?» (слайс IE): «зачем», пронумерованные шаги, кнопка
    // озвучки и два действия внизу. Берём самую длинную — приём платежей у
    // предприятия (пять шагов плюс блок согласия с кнопкой включения).
    `/ru/help/co-payments?company=${companyId}`,
    // Та же страница у личного раздела: без блока согласия, но с «Попробовать».
    "/ru/help/me-payments",
    // Свои чеки покупателя (слайс CK).
    "/ru/cabinet/receipts",
    // Свой чек с живой заявкой на возврат (слайс HN): состояние, срок и фото в одной
    // узкой колонке — пустой лист мерить бессмысленно (находка CC).
    `/ru/cabinet/receipts/${returnSaleId}`,
    // Профиль специалиста (слайс DB): плитки профессий, редактор графика семь на
    // три и список часовых поясов — самая плотная сетка личного кабинета.
    "/ru/cabinet/specialist",
    // Форма направления услуг (слайс GF): плитки профессий, поле зоны с картой,
    // неделя семь на три и выбор «от чьего имени» — самая плотная сетка кабинета.
    `/ru/cabinet/specialist/services/${serviceId}`,
    "/ru/cabinet/orders",
    // Предложения компаний глазами человека (слайс GG): разговор, решение с
    // причиной и кнопки резюме в одной узкой колонке.
    "/ru/cabinet/referrals",
    `/ru/r/${referralCode}`,
    "/ru/cabinet/offers",
    `/ru/cabinet/offers/${offerId}`,
    "/ru/cabinet/pro-chats",
    `/ru/cabinet/pro-chats/${proThreadId}`,
    // Закрытое досье (слайс DF): форма бумаги с двумя полями даты, плитками
    // видов и файловым полем — у него подпись у браузера своя и по-русски
    // длиннее (находка живого прогона CC).
    "/ru/cabinet/dossier",
    // Каталог специалистов (слайс DC): плитки профессий с числами и список
    // карточек — публичная страница, но попадают в неё плиткой кабинета.
    "/ru/pro",
    // Клиентские предприятия налогового консультанта (слайс HO): строка со сроком
    // отчётности, закрытым месяцем и двумя кнопками в одной узкой колонке.
    "/ru/cabinet/clients",
    "/ru/cabinet/companies",
    "/ru/cabinet/companies/new",
    base,
    // Виды деятельности и модули (слайс GS): шесть плиток выбора в две колонки и
    // список модулей, где у погашенного строка причины — самое длинное слово экрана.
    `${base}/modules`,
    // Мастер запуска (слайс GT): семь шагов с перечнем недостающего — самая длинная
    // строка подсказки кабинета, и она же разная по состояниям.
    `${base}/start`,
    `${base}?edit=1`,
    // Сводка рабочего дня (слайс CM): пять плиток с деньгами в подписи — валютная
    // строка по-русски длиннее английской, и ровно она однажды уехала бы вбок.
    `${base}/dashboard`,
    `${base}/g/showcase`,
    `${base}/g/household`,
    `${base}/g/order`,
    `${base}/points`,
    // Досье специалистов глазами нанимателя (слайс DF).
    `${base}/dossiers`,
    // Поиск специалистов и предложения (слайс GG): форма отбора в два столбца,
    // карточки выдачи с ником и списком направлений.
    `${base}/specialists`,
    `${base}/specialists/${offerId}`,
    // Приём платежей (слайс CP): номер магазина, номер ссылки и код — самые длинные
    // неразрывные строки кабинета, и ровно они уезжают вбок на 280 px.
    `${base}/payments`,
    // Сотрудники и трудовые договоры (слайс HK): карточка условий с длинной должностью,
    // подписи и строка заявления с комментарием.
    `${base}/staff`,
    `/ru/cabinet/contracts/${contractId}`,
    // Подтверждение личности: шаг посреди этой же работы.
    "/ru/cabinet/reauth",
    // Приглашения в участники паспорта (слайс ED): карточка с выбором предприятия
    // плитками и блоками — её открывают из плитки кабинета.
    "/ru/cabinet/product-invites",
    `${base}/products`,
    `${base}/products/${productId}`,
    // Страница варианта (слайс DT): раздел «Это вариант» со значениями осей.
    `${base}/products/${variantId}`,
    // Мастер создания в один поток (слайс DK): полоса шагов, плитки типов и категорий
    // и предпросмотр на одном экране — самая широкая сетка раздела «Товары».
    `${base}/products/new`,
    `${base}/products/new?draft=${productId}`,
    // Согласие на публикацию в облако (слайс DH).
    `${base}/products/${productId}/publish`,
    // Слайс EE: согласование блоков — список заявок с «было → стало» и таблица версий
    // с хэшем в 64 знака, то есть ровно те длинные слова, что ломают узкий экран.
    `${base}/products/${productId}/approval`,
    // Аналитика паспорта (слайс EL): плитки итогов, диапазон цен по валютам и список
    // продавцов с городами полок — длинные названия предприятий в строке.
    `${base}/products/${productId}/analytics`,
    // Массовая загрузка номенклатуры (слайс DU): выбор файла, сводка пакета и строки
    // файла со своими кодами отказа — поле выбора файла и есть то, что уезжало вбок на
    // 280 px у бумаг предприятия (находка CC).
    `${base}/products/import`,
    // Рабочее пространство паспорта (слайс FF): полнота по блокам, заметки с длинными
    // неразрывными словами и заготовки задач в одной узкой колонке.
    `${base}/products/${productId}/workspace`,
    // Этикетки на упаковку (слайс FA): лист QR-кодов с длинными адресами GS1 и кодами
    // партий — неразрывные строки в узкой карточке.
    `${base}/products/${productId}/labels`,
    // Слайс EW: вкладка «Закупки» паспорта — история заказов по позиции с последней
    // репликой и значком непрочитанного, то есть длинные строки в узкой колонке.
    `${base}/products/${productId}/supply`,
    `${base}/sales`,
    // Возвраты (слайс HN): список заявок с причиной и сроком и страница заявки — сетка
    // фактов, слова покупателя неразрывным словом и пять плиток ответа.
    `${base}/returns`,
    `${base}/returns/${returnRequestId}`,
    // Отчётность (слайс CL): сводка, выгрузка и ключи API — таблиц на экране больше
    // всего, и сюда же пришёл период с двумя полями даты.
    `${base}/reports`,
    // Криптоучёт (слайс CR): адреса и хеши транзакций — самые длинные неразрывные
    // строки во всём кабинете, и ровно они уезжают вбок на узком экране.
    `${base}/crypto`,
    // Бухгалтерия (слайс HJ): итоги по счетам тремя числами в строке и карточки
    // документов с проводками «счёт ← счёт» — самые длинные русские подписи раздела.
    `${base}/accounting`,
    // Табель (слайс HL): три числа итогов в строке, длинные русские причины «начисления
    // нет» и форма отметки с выбором из тридцати одного дня — мерить надо месяц с
    // живым договором, иначе на экране только строка «никто не работал» (находка CC).
    `${base}/timesheet`,
    `${base}/warehouses`,
    // Один склад (слайс EY): остатки по партиям со сроками, список партий и форма
    // движения с кодом партии и датой — самая плотная сетка раздела складов.
    `${base}/warehouses/${warehouseId}`,
    // Расписание занятий (слайс DI): семь плиток дней недели, список часовых поясов и
    // четыре числовых поля в одной сетке — самая плотная форма раздела «хозяйство».
    `${base}/classes`,
    // Рабочий лист преподавателя (слайс FL): имя с согласия, `@логин`, счёт посещений,
    // заметка с неразрывным словом и две кнопки действий в одной строке.
    `${base}/classes/${classSlotId}`,
    `${base}/classes/${pastClassSlotId}`,
    // Личная бухгалтерия самозанятого (слайс HM): настройка из восьми полей, карточки
    // работ с бумагами, расходы с категориями и отчёт по валютам — самые длинные
    // русские подписи личного кабинета.
    "/ru/cabinet/self-employed",
    "/ru/cabinet/self-employed/expenses",
    "/ru/cabinet/self-employed/reports?range=month",
    // Свои записи покупателя (слайс DI) плюс переключатель согласия на имя (FL) и живой
    // подарок с отзывом (HR).
    "/ru/cabinet/classes",
    // Страница подарка (слайс HR): длинное пожелание человека и адрес почты получателя.
    `/ru/gift/${giftToken}`,
    // Мои курсы покупателя (слайс EC): плитки курсов и список своих устройств.
    "/ru/cabinet/courses",
    // Мини-паспорта частного лица (слайс DN): мастер из трёх шагов с плитками
    // тринадцати категорий, восьми единиц и картой зоны — самая плотная форма
    // личного кабинета.
    "/ru/cabinet/mini",
    "/ru/cabinet/mini/new",
    `${base}/supply`,
    // Один заказ (слайс EV): причины расчёта, числа товароведа, поправка и утверждение —
    // самая плотная строка раздела, и по-русски подписи длиннее английских.
    `${base}/supply/${supplyOrderId}`,
    // Слайс EW: предложение поставщика «было → стало» и переписка на той же доске.
    `${base}/supply/${channelOrderId}`,
    `${base}/promos`,
    // Покупатели (слайс CN): шесть плиток сегментов и список с чипами признаков —
    // по-русски подписи сегментов длиннее английских.
    `${base}/customers`,
    // Отзывы и вопросы глазами продавца (слайс DM): сводка со звёздами и две ленты
    // строк с чипами «ждёт ответа».
    `${base}/reviews`,
    `${base}/ads`,
    // Фирменный QR (слайс HD): предпросмотр кода, два поля цвета, плитки знака и
    // размера — узкие строки с длинными русскими подписями.
    `${base}/brand-qr`,
    // Та же студия в правке: форма места, бумаги и предпросмотр появляются только тут.
    `${base}/ads?ad=${adId}`,
    `${base}/loyalty`,
    `${base}/tasks`,
    // Автоматизация (слайс CO): конструктор правил — самая высокая форма кабинета,
    // и в ней рядом стоят плитки триггеров, списки условий и чипы получателей.
    `${base}/automation`,
    `${base}/chat`,
    // Заявки о цене (слайс ER): строки торга с ценами и записками, и форма хода.
    `${base}/price-requests`,
    `${base}/team`,
    // Политики паспорта (слайс ES): самая длинная форма кабинета — плитки режимов,
    // два выбора стран, вилка кэшбэка и плитки категорий в одном экране.
    `${base}/policies`,
    // Та же страница с раскрытой формой: свёрнутую мерить бессмысленно (находка CC).
    `${base}/policies?new=1`,
    // Подтверждения экспертов (слайс FD): очередь с живой заявкой и открытой формой
    // подписи — три поля, подсказка про бумагу и срок.
    `${base}/attestations`,
    `${base}/journal`,
  ];

  // Имя cookie — с приставкой `__Secure-`: Auth.js выбирает её по `AUTH_URL`
  // (он https), а не по тому, куда стучится e2e. С простым `authjs.session-token`
  // все экраны отдавали 307 на вход, и тест проходил бы, ничего не измерив.
  // http://127.0.0.1 Chromium считает доверенным источником, поэтому приставка
  // принимается и на нём.
  const host = new URL(baseURL ?? "http://127.0.0.1:3000").hostname;
  await context.addCookies([
    {
      name: "__Secure-authjs.session-token",
      value: sessionToken,
      domain: host,
      path: "/",
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
    },
  ]);

  // Доказательство входа: без него проверка ширины мерила бы страницу входа.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await expect(page.locator("h1")).toContainText("E2E hscroll");

  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 844 });
    for (const path of paths) {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      const over = await page.evaluate(() => {
        const doc = document.documentElement;
        const slack = 1; // округление устройства — не прокрутка
        if (doc.scrollWidth <= doc.clientWidth + slack) return null;
        // Называем виновника: «страница шире окна» без него не починить.
        let worst: { tag: string; cls: string; right: number } | null = null;
        for (const el of Array.from(document.querySelectorAll("body *"))) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 && r.height === 0) continue;
          if (r.right > doc.clientWidth + slack && (!worst || r.right > worst.right)) {
            worst = {
              tag: el.tagName.toLowerCase(),
              cls: String((el as HTMLElement).className ?? "").slice(0, 120),
              right: Math.round(r.right),
            };
          }
        }
        return { scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth, worst };
      });
      expect(over, `${path} @ ${width}px`).toBeNull();
    }
  }

  // Условия по странам (слайс EI) раскрываются нажатием: свёрнутую карточку мерить
  // бессмысленно — поля цены, валюты и два текстовых поля появляются только внутри.
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${base}/products/${productId}`, { waitUntil: "domcontentloaded" });
    await page
      .getByRole("listitem")
      .filter({ hasText: "Германия" })
      .getByRole("button", { name: /^Изменить$/ })
      .first()
      .click();
    await expect(page.getByRole("button", { name: "Сохранить условия" })).toBeVisible();
    const over = await page.evaluate(() => {
      const doc = document.documentElement;
      return doc.scrollWidth <= doc.clientWidth + 1 ? null : { scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth };
    });
    expect(over, `country terms open @ ${width}px`).toBeNull();
  }

  // Студия картинок (слайс GL) раскрывается нажатием: свёрнутая кнопка — одна строка,
  // мерить в ней нечего. Результат «до/после» сюда не заводим: его показывает только
  // задание, заведённое этим же окном, то есть платный вызов чужой службы — в границе
  // ширины экрана ему не место. Нет ключа — нет и кнопки: тогда шаг пропускаем.
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${base}/products/${productId}`, { waitUntil: "domcontentloaded" });
    const open = page.getByRole("button", { name: /Создать картинку с ИИ/ }).first();
    if ((await open.count()) === 0) break;
    await open.click();
    await expect(page.getByRole("textbox", { name: "Задание" })).toBeVisible();
    const over = await page.evaluate(() => {
      const doc = document.documentElement;
      return doc.scrollWidth <= doc.clientWidth + 1 ? null : { scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth };
    });
    expect(over, `image studio open @ ${width}px`).toBeNull();
  }

  // Карточка ученика (слайс GZ) раскрывается нажатием на строку группы: свёрнутая
  // строка — три короткие строки текста, а внутри листа сетка фактов три в ряд, номер
  // телефона, адрес почты и четыре кнопки действий (находка CC о свёрнутой форме).
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${base}/classes/${classSlotId}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /E2E hscroll/ }).first().click();
    await expect(page.getByRole("button", { name: "Напомнить о занятии" })).toBeVisible();
    const over = await page.evaluate(() => {
      const doc = document.documentElement;
      return doc.scrollWidth <= doc.clientWidth + 1 ? null : { scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth };
    });
    expect(over, `roster person sheet @ ${width}px`).toBeNull();
  }

  // Вторая половина той же жалобы, и причина у неё другая: Safari на iPhone
  // приближает страницу, когда фокус попадает в поле с кеглем меньше 16 px, и
  // после этого страница ездит боком. Мерим кегль, а не последствие: прокрутки
  // в Chromium при этом нет вовсе, и первая проверка такое пропускает.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of [`${base}/ads?ad=${adId}`, `${base}?edit=1`, `${base}/points`]) {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    const small = await page.evaluate(() => {
      const out: { tag: string; type: string; size: number }[] = [];
      for (const el of Array.from(document.querySelectorAll("input, select, textarea"))) {
        const e = el as HTMLInputElement;
        const type = (e.getAttribute("type") ?? "").toLowerCase();
        if (["checkbox", "radio", "range", "color", "hidden", "file"].includes(type)) continue;
        const r = e.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        const size = parseFloat(getComputedStyle(e).fontSize);
        if (size < 16) out.push({ tag: e.tagName.toLowerCase(), type, size });
      }
      return out;
    });
    expect(small, `${path}: поля мельче 16px — Safari приблизит страницу при фокусе`).toEqual([]);
  }
});
