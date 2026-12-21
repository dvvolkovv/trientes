/**
 * Посев живого прогона HD: предприятие с логотипом, точкой, занятием с билетом,
 * абонементом, товаром с партией и чеком — то есть все пять мест, где предприятие
 * показывает код покупателю.
 */
import { randomBytes, createHash } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassToken, passTokenFor } from "../src/lib/passes/code";

const TAG = "hdlive";
const hash = (t: string) => createHash("sha256").update(t).digest("hex");

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "HD Owner", role: "USER", preferredLocale: "ru" },
  });
  const marketer = await prisma.user.create({
    data: { username: `${TAG}_marketer`, name: "HD Marketer", role: "USER", preferredLocale: "ru" },
  });
  const buyer = await prisma.user.create({
    data: { username: `${TAG}_buyer`, name: "HD Buyer", role: "USER", preferredLocale: "ru" },
  });

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} GmbH`,
      displayName: `${TAG} студия`,
      status: "APPROVED",
      country: "Austria",
      countryCode: "AT",
      city: "Wien",
      // адрес ставится после создания: в нём номер самой строки
      logoUrl: null,
      activities: ["classes", "goods"],
      members: {
        create: [
          { userId: owner.id, role: "OWNER" },
          { userId: marketer.id, role: "EDITOR" },
        ],
      },
    },
  });

  await prisma.company.update({
    where: { id: company.id },
    data: { logoUrl: `/uploads/companies/${company.id}/logo.png` },
  });

  const point = await prisma.companyPoint.create({
    data: {
      companyId: company.id,
      name: `${TAG} зал`,
      type: "SALES_OFFICE",
      status: "APPROVED",
      lat: 48.2082,
      lon: 16.3738,
      city: "Wien",
      countryCode: "AT",
      timezone: "Europe/Vienna",
    },
  });

  const klass = await prisma.product.create({
    data: {
      slug: `${TAG}-yoga`,
      name: `${TAG} хатха-йога`,
      kind: "CLASS",
      category: "services",
      language: "ru",
      description: "Живой прогон слайса HD: описание для уровня паспорта и ничего более.",
      createdByCompanyId: company.id,
      publishedAt: new Date(),
      photos: [{ url: "/uploads/products/hdlive/a.jpg" }],
    },
  });
  const pass = await prisma.product.create({
    data: {
      slug: `${TAG}-pass10`,
      name: `${TAG} абонемент 10`,
      kind: "PASS",
      category: "services",
      language: "ru",
      description: "Живой прогон слайса HD: описание для уровня паспорта и ничего более.",
      createdByCompanyId: company.id,
      publishedAt: new Date(),
      photos: [{ url: "/uploads/products/hdlive/b.jpg" }],
    },
  });
  const tea = await prisma.product.create({
    data: {
      slug: `${TAG}-tea`,
      name: `${TAG} чай`,
      kind: "GOODS",
      category: "food",
      language: "ru",
      gtin: "4006381333931",
      description: "Живой прогон слайса HD: чай для наклейки с партией.",
      createdByCompanyId: company.id,
      publishedAt: new Date(),
      photos: [{ url: "/uploads/products/hdlive/c.jpg" }],
    },
  });

  const offerClass = await prisma.productOffer.create({
    data: { companyId: company.id, productId: klass.id, price: 18, currency: "EUR", unit: "place" },
  });
  await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: pass.id,
      price: 150,
      currency: "EUR",
      unit: "visit",
      passVisits: 10,
      passValidDays: 60,
    },
  });
  await prisma.productOffer.create({
    data: { companyId: company.id, productId: tea.id, price: 9, currency: "EUR", unit: "pcs", lotTracking: true },
  });

  const shelf = await prisma.warehouse.create({
    data: { companyId: company.id, name: `${TAG} полка`, kind: "SHELF", pointId: point.id, countryCode: "AT" },
  });
  const lot = await prisma.productLot.create({
    data: { companyId: company.id, productId: tea.id, code: "L-HD-1", expiresAt: new Date(Date.now() + 90 * 864e5) },
  });
  await prisma.stockBalance.create({
    data: {
      warehouseId: shelf.id,
      productId: tea.id,
      lotId: lot.id,
      lotKey: lot.id,
      qty: 20,
      expiresAt: lot.expiresAt!,
    },
  });

  const starts = new Date(Date.now() + 3 * 3600e3);
  const slot = await prisma.classSlot.create({
    data: {
      companyId: company.id,
      offerId: offerClass.id,
      productId: klass.id,
      pointId: point.id,
      startsAt: starts,
      endsAt: new Date(starts.getTime() + 3600e3),
      timezone: "Europe/Vienna",
      capacity: 10,
      bookedSeats: 1,
      status: "SCHEDULED",
    },
  });
  const ticketToken = randomBytes(24).toString("base64url");
  await prisma.classBooking.create({
    data: {
      slotId: slot.id,
      userId: buyer.id,
      status: "BOOKED",
      ticketHash: hash(ticketToken),
      payMethod: "CASH",
      payAmount: 18,
      payCurrency: "EUR",
    },
  });

  const passId = `hdlive-pass-${randomBytes(6).toString("hex")}`;
  const issued = await prisma.pass.create({
    data: {
      id: passId,
      tokenHash: hashPassToken(passTokenFor(passId, 1)),
      companyId: company.id,
      productId: pass.id,
      number: 1,
      status: "ACTIVE",
      totalVisits: 10,
      usedVisits: 0,
      validDays: 60,
      activatedAt: new Date(),
      expiresAt: new Date(Date.now() + 60 * 864e5),
      holderUserId: buyer.id,
      issuedToName: "HD Buyer",
      activationHash: hash("TRN-HDLI-VE01"),
      activationPrefix: "TRN-HDLI",
      activationExpiresAt: new Date(Date.now() + 365 * 864e5),
    },
  });

  const sessions = [] as { user: string; token: string }[];
  for (const u of [owner, marketer, buyer]) {
    const token = randomBytes(24).toString("hex");
    await prisma.session.create({
      data: { sessionToken: token, userId: u.id, expires: new Date(Date.now() + 30 * 864e5), createdAt: new Date() },
    });
    sessions.push({ user: u.username!, token });
  }

  console.log(
    JSON.stringify(
      {
        companyId: company.id,
        pointId: point.id,
        shelfId: shelf.id,
        products: { klass: klass.slug, pass: pass.slug, tea: tea.slug, teaId: tea.id },
        slotId: slot.id,
        ticketToken,
        passId: issued.id,
        passToken: passTokenFor(issued.id, 1),
        sessions,
      },
      null,
      1,
    ),
  );
}

main().finally(() => prisma.$disconnect());
