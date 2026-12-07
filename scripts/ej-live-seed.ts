/**
 * Посев живого прогона слайса EJ (гарантия, возврат и отмена, ТЗ WPP 12.6):
 * продавец с предприятием в Австрии, опубликованный паспорт товара с гарантией
 * производителя, предложение со своей гарантией и возвратом, страновые условия
 * Германии, паспорт занятия с двумя будущими слотами и записью покупателя.
 *
 * Уборка — `scripts/ej-live-clean.ts`. Живые записи не трогаем: прогон идёт на своём.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes, createHash } from "node:crypto";

const TAG = "ejlive";

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5) },
  });
  return token;
}

async function main() {
  const seller = await prisma.user.create({
    data: { username: `${TAG}_seller`, name: "EJ продавец", preferredLocale: "ru", role: "USER" },
  });
  const buyer = await prisma.user.create({
    data: { username: `${TAG}_buyer`, name: "EJ покупатель", preferredLocale: "ru", role: "USER" },
  });

  const co = await prisma.company.create({
    data: {
      ownerUserId: seller.id,
      legalName: `${TAG} shop GmbH`,
      displayName: `${TAG} лавка`,
      country: "AT",
      countryCode: "AT",
      city: "Wien",
      status: "APPROVED",
      timezone: "Europe/Vienna",
      // Политика возврата предприятия — третья ступень лестницы (BN).
      returnDays: 14,
      returnPolicy: "Обмен и возврат в течение двух недель по чеку.",
      members: { create: { userId: seller.id, role: "OWNER" } },
    },
  });

  // Товар: гарантия производителя в паспорте, гарантия и возврат продавца в предложении.
  const goods = await prisma.product.create({
    data: {
      slug: `${TAG}-kettle`,
      name: `${TAG} чайник`,
      kind: "GOODS",
      category: "electronics",
      language: "ru",
      description:
        "Электрический чайник. Описание набрано ради живого прогона гарантии и возврата и будет убрано вместе с записью.",
      photos: [{ url: `/uploads/products/${co.id}/ejlivekettle.jpg` }] as never,
      createdByCompanyId: co.id,
      ownerCompanyId: co.id,
      publishedAt: new Date(),
      publishedById: seller.id,
      publishConsentVersion: "wpp-1",
      // Гарантия производителя (ТЗ 12.6): срок месяцами и условия словами.
      warrantyMonths: 24,
      warrantyTerms: "Гарантия производителя на нагревательный элемент и корпус. Не распространяется на накипь.",
    },
  });

  const goodsOffer = await prisma.productOffer.create({
    data: {
      companyId: co.id,
      productId: goods.id,
      price: 39.9,
      currency: "EUR",
      unit: "pcs",
      sellCountries: ["AT", "DE"],
      sellChannels: ["OFFLINE", "ONLINE"],
      // Гарантия и возврат продавца — средняя ступень лестницы.
      warrantyMonths: 36,
      warrantyTerms: "Наша расширенная гарантия: меняем на новый в магазине.",
      returnDays: 30,
      returnPolicy: "Возврат в течение 30 дней в любой нашей точке.",
    },
  });
  // Германия: законный срок свой — видно, что страна сильнее предложения.
  await prisma.offerCountryTerms.create({
    data: {
      offerId: goodsOffer.id,
      country: "DE",
      warrantyMonths: 24,
      returnDays: 14,
    },
  });

  // Занятие: два будущих слота — на втором проверяется перенос записи.
  const klass = await prisma.product.create({
    data: {
      slug: `${TAG}-yoga`,
      name: `${TAG} хатха-йога`,
      kind: "CLASS",
      category: "services",
      language: "ru",
      description:
        "Занятие хатха-йогой. Описание набрано ради живого прогона переноса записи и будет убрано вместе с записью.",
      photos: [{ url: `/uploads/products/${co.id}/ejliveyoga.jpg` }] as never,
      createdByCompanyId: co.id,
      ownerCompanyId: co.id,
      publishedAt: new Date(),
      publishedById: seller.id,
      publishConsentVersion: "wpp-1",
    },
  });

  const point = await prisma.companyPoint.create({
    data: {
      companyId: co.id,
      name: `${TAG} студия`,
      type: "SALES_OFFICE",
      status: "APPROVED",
      lat: 48.2082,
      lon: 16.3738,
      city: "Wien",
      countryCode: "AT",
      timezone: "Europe/Vienna",
    },
  });

  const classOffer = await prisma.productOffer.create({
    data: {
      companyId: co.id,
      productId: klass.id,
      price: 18,
      currency: "EUR",
      unit: "place",
      sellCountries: ["AT"],
      sellChannels: ["OFFLINE"],
      // Срок своевременной отмены (EA) — им же ограничен перенос (EJ).
      cancelCutoffHours: 24,
      cancelPolicy: "Отмена позже чем за сутки — занятие считается проведённым.",
      providerCancelTerms: "Если занятие отменим мы — переносим на любое другое или возвращаем оплату.",
    },
  });

  const day = 864e5;
  const slots = [];
  for (const [i, shift] of [3, 5, 1].entries()) {
    const startsAt = new Date(Date.now() + shift * day);
    startsAt.setUTCHours(17, 0, 0, 0);
    slots.push(
      await prisma.classSlot.create({
        data: {
          productId: klass.id,
          offerId: classOffer.id,
          companyId: co.id,
          pointId: point.id,
          startsAt,
          endsAt: new Date(startsAt.getTime() + 60 * 60000),
          timezone: "Europe/Vienna",
          capacity: i === 2 ? 1 : 8,
          online: false,
        },
      }),
    );
  }

  // Запись покупателя на первое занятие: с неё и проверяется перенос.
  const token = randomBytes(24).toString("hex");
  const booking = await prisma.classBooking.create({
    data: {
      slotId: slots[0].id,
      userId: buyer.id,
      ticketHash: createHash("sha256").update(token).digest("hex"),
    },
  });
  await prisma.classSlot.update({ where: { id: slots[0].id }, data: { bookedSeats: 1 } });

  // Третий слот через сутки — ровно на границе срока отмены: на нём видно отказ «поздно».
  console.log(
    JSON.stringify(
      {
        companyId: co.id,
        goods: { id: goods.id, slug: goods.slug, offerId: goodsOffer.id },
        klass: { id: klass.id, slug: klass.slug, offerId: classOffer.id },
        slots: slots.map((s) => ({ id: s.id, startsAt: s.startsAt, capacity: s.capacity })),
        bookingId: booking.id,
        ticket: token,
        seller: { username: seller.username, token: await session(seller.id) },
        buyer: { username: buyer.username, token: await session(buyer.id) },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
