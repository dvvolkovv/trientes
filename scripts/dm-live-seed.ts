/**
 * Посев живого прогона слайса DM (отзывы и вопросы покупателей). Снимает `dm-live-clean.ts`.
 *
 *   npx tsx scripts/dm-live-seed.ts
 *
 * Своё предприятие — живых мерчантов прогон не трогает. Нужны разом все три факта
 * покупки (чек кассы, запись на прошедшее занятие, активированный абонемент), покупатель
 * **без** покупки (ему формы быть не должно), сотрудник с правом отвечать и сотрудник
 * без него, и модератор платформы с правом на очередь `products` (ему и только ему
 * положена кнопка скрытия).
 */
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes as rnd } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";
import { sealSecret } from "../src/lib/mfa/secret-store";

const TAG = "dmlive";
const PASSWORD = "dm-live-pass-7731";
const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
  "base64",
);

async function user(suffix: string, name: string, role: "USER" | "STAFF" = "USER", mfa = false) {
  const row = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      name,
      role,
      passwordHash: await hashPassword(PASSWORD),
      preferredLocale: "ru",
      accounts: { create: { provider: "credentials", providerAccountId: `${TAG}_${suffix}`, type: "credentials" } },
    },
    select: { id: true },
  });
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: {
      sessionToken: token,
      userId: row.id,
      expires: new Date(Date.now() + 864e5),
      // Сотруднику платформы второй фактор обязателен (BA): без штампа любая страница
      // админки уводит на его заведение, и прогон упёрся бы в него (находка CI).
      mfaAt: mfa ? new Date() : null,
    },
  });
  return { id: row.id, token };
}

async function main() {
  const owner = await user("owner", "DM live owner");
  const manager = await user("manager", "DM live manager");
  const keeper = await user("keeper", "DM live keeper");
  const buyer = await user("buyer", "Мария Иванова");
  const student = await user("student", "Пётр Сидоров");
  const stranger = await user("stranger", "DM live stranger");
  const mod = await user("mod", "DM live moderator", "STAFF", true);

  await prisma.staffMember.create({
    data: {
      userId: mod.id,
      title: "DM live reviewer",
      invitedById: owner.id,
      accessReviewAt: new Date(Date.now() + 180 * 864e5),
    },
  });
  await prisma.staffGrant.create({ data: { userId: mod.id, queue: "products", level: "APPROVE" } });
  // Сотруднику платформы второй фактор обязателен по роли (BA): без заведённой строки
  // калитка отвечает «заведите фактор», и прогон не доходит до самих отзывов. Ключ
  // настоящий — шифруется тем же `sealSecret`, что и в живом заведении.
  await prisma.staffMfa.create({
    data: { userId: mod.id, kind: "TOTP", secretEnc: sealSecret(rnd(20)), confirmedAt: new Date() },
  });

  const mine = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} s.r.o.`,
      displayName: `${TAG} студия`,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Prague",
      address: "Dlouhá 14, 11000 Prague, Czechia",
      description: "Временное предприятие живого прогона DM.",
      category: "wellness",
      timezone: "Europe/Prague",
      members: { create: [{ userId: owner.id, role: "OWNER" }] },
    },
    select: { id: true },
  });

  // Второе предприятие — чтобы проверить, что чужой продавец отвечать не вправе.
  const other = await prisma.company.create({
    data: {
      ownerUserId: stranger.id,
      legalName: `${TAG} other s.r.o.`,
      displayName: `${TAG} чужая лавка`,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Brno",
      address: "Masarykova 1, Brno",
      description: "Чужое предприятие живого прогона DM.",
      members: { create: [{ userId: stranger.id, role: "OWNER" }] },
    },
    select: { id: true },
  });

  // Менеджер отвечает покупателям (`customers: EDIT`), кладовщик — нет.
  const mgrRole = await prisma.companyTeamRole.create({
    data: { companyId: mine.id, name: `${TAG} менеджер`, permissions: { customers: "EDIT", products: "VIEW" } },
    select: { id: true },
  });
  const keepRole = await prisma.companyTeamRole.create({
    data: { companyId: mine.id, name: `${TAG} кладовщик`, permissions: { warehouses: "EDIT" } },
    select: { id: true },
  });
  await prisma.companyMember.create({ data: { companyId: mine.id, userId: manager.id, role: "VIEWER", roleId: mgrRole.id } });
  await prisma.companyMember.create({ data: { companyId: mine.id, userId: keeper.id, role: "VIEWER", roleId: keepRole.id } });

  const dir = join(ROOT, mine.id);
  await mkdir(dir, { recursive: true });
  const photo = `${randomBytes(16).toString("hex")}.png`;
  await writeFile(join(dir, photo), PNG);
  const url = `/uploads/products/${mine.id}/${photo}`;

  const point = await prisma.companyPoint.create({
    data: {
      companyId: mine.id,
      name: `${TAG} студия`,
      type: "SALES_OFFICE",
      status: "APPROVED",
      countryCode: "CZ",
      city: "Prague",
      address: "Dlouhá 14",
      lat: 50.0885,
      lon: 14.4235,
      timezone: "Europe/Prague",
    },
    select: { id: true },
  });

  // 1) Товар с чеком кассы.
  const tea = await prisma.product.create({
    data: {
      slug: `${TAG}-tea`,
      kind: "GOODS",
      name: `${TAG} чай зелёный`,
      brand: `${TAG} studio`,
      category: "food",
      language: "ru",
      description: "Зелёный чай крупным листом, сбор весенний. Пачка 100 грамм.",
      photos: [{ url }],
      createdByCompanyId: mine.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
    select: { id: true, slug: true },
  });
  const teaOffer = await prisma.productOffer.create({
    data: { companyId: mine.id, productId: tea.id, price: 9, currency: "EUR", unit: "pcs", cashbackPercent: 3, status: "ACTIVE" },
    select: { id: true },
  });

  const sale = await prisma.sale.create({
    data: {
      companyId: mine.id,
      number: 1,
      pointId: point.id,
      currency: "EUR",
      listTotal: 9,
      total: 9,
      cashbackTotal: 0.27,
      payment: "CASH",
      status: "COMPLETED",
      buyerUserId: buyer.id,
      buyerClaimedAt: new Date(),
      createdById: owner.id,
      lines: {
        create: [{ productId: tea.id, name: `${TAG} чай зелёный`, unit: "pcs", qty: 1, listPrice: 9, price: 9, cashbackAmount: 0.27, cashbackPercent: 3 }],
      },
    },
    select: { id: true },
  });

  // 2) Занятие: слот в прошлом + запись (право на отзыв появляется после начала).
  const yoga = await prisma.product.create({
    data: {
      slug: `${TAG}-hatha`,
      kind: "CLASS",
      name: `${TAG} хатха-йога`,
      category: "services",
      language: "ru",
      description: "Спокойная практика на час: дыхание, вытяжение и простые асаны.",
      photos: [{ url }],
      createdByCompanyId: mine.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
    select: { id: true, slug: true },
  });
  const yogaOffer = await prisma.productOffer.create({
    data: { companyId: mine.id, productId: yoga.id, price: 20, currency: "EUR", unit: "place", status: "ACTIVE" },
    select: { id: true },
  });
  const past = new Date(Date.now() - 3 * 3600_000);
  const future = new Date(Date.now() + 3 * 864e5);
  const pastSlot = await prisma.classSlot.create({
    data: {
      offerId: yogaOffer.id,
      companyId: mine.id,
      productId: yoga.id,
      startsAt: past,
      endsAt: new Date(past.getTime() + 3600_000),
      timezone: "Europe/Prague",
      capacity: 12,
      bookedSeats: 1,
      pointId: point.id,
      createdById: owner.id,
    },
    select: { id: true },
  });
  const futureSlot = await prisma.classSlot.create({
    data: {
      offerId: yogaOffer.id,
      companyId: mine.id,
      productId: yoga.id,
      startsAt: future,
      endsAt: new Date(future.getTime() + 3600_000),
      timezone: "Europe/Prague",
      capacity: 12,
      bookedSeats: 1,
      pointId: point.id,
      createdById: owner.id,
    },
    select: { id: true },
  });
  await prisma.classBooking.create({
    data: { slotId: pastSlot.id, userId: student.id, status: "ATTENDED", ticketHash: randomBytes(16).toString("hex"), markedAt: new Date(), markedById: owner.id },
  });
  // Запись на будущее занятие у «постороннего»: право на отзыв она давать не должна.
  await prisma.classBooking.create({
    data: { slotId: futureSlot.id, userId: stranger.id, status: "BOOKED", ticketHash: randomBytes(16).toString("hex") },
  });

  // 3) Абонемент: активированный — право на отзыв о самом абонементе.
  const passProduct = await prisma.product.create({
    data: {
      slug: `${TAG}-pass10`,
      kind: "PASS",
      name: `${TAG} абонемент на 10 занятий`,
      category: "services",
      language: "ru",
      description: "Десять посещений любой практики студии в течение шестидесяти дней.",
      photos: [{ url }],
      createdByCompanyId: mine.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
    select: { id: true, slug: true },
  });
  const passOffer = await prisma.productOffer.create({
    data: {
      companyId: mine.id,
      productId: passProduct.id,
      price: 150,
      currency: "EUR",
      unit: "visit",
      status: "ACTIVE",
      passVisits: 10,
      passValidDays: 60,
    },
    select: { id: true },
  });
  await prisma.pass.create({
    data: {
      companyId: mine.id,
      number: 1,
      productId: passProduct.id,
      offerId: passOffer.id,
      totalVisits: 10,
      usedVisits: 1,
      validDays: 60,
      activationHash: randomBytes(16).toString("hex"),
      activationPrefix: "TRN-DMLI",
      activationExpiresAt: new Date(Date.now() + 300 * 864e5),
      holderUserId: student.id,
      activatedAt: new Date(Date.now() - 864e5),
      expiresAt: new Date(Date.now() + 59 * 864e5),
      tokenHash: randomBytes(16).toString("hex"),
      status: "ACTIVE",
      issuedById: owner.id,
    },
  });

  // Чужая лавка тоже продаёт чай: её ответ на вопрос законен, а отзыв о ней — нет
  // (покупки у неё нет).
  await prisma.productOffer.create({
    data: { companyId: other.id, productId: tea.id, price: 11, currency: "EUR", unit: "pcs", status: "ACTIVE" },
  });

  console.log(
    JSON.stringify(
      {
        password: PASSWORD,
        tokens: {
          owner: owner.token,
          manager: manager.token,
          keeper: keeper.token,
          buyer: buyer.token,
          student: student.token,
          stranger: stranger.token,
          mod: mod.token,
        },
        ids: { owner: owner.id, buyer: buyer.id, student: student.id, mod: mod.id, company: mine.id, other: other.id },
        products: { tea, yoga, pass: passProduct },
        sale: sale.id,
        offers: { tea: teaOffer.id, yoga: yogaOffer.id, pass: passOffer.id },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
