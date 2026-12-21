"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { notifyInUserLocale } from "@/lib/notify-user-locale";
import { parseResetIdentifier } from "@/lib/password-reset";
import { attrValueOf, pickAttributes } from "@/lib/products/variants";
import { hasOpenGift } from "@/lib/gifts/read";
import { sendEmail } from "@/lib/email";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";
import { giftUrl } from "@/lib/gifts/token";
import {
  GIFTS_PER_DAY,
  acceptAllowed,
  giftExpiry,
  giftableBooking,
  giftablePass,
  parseGiftMessage,
  type AcceptReason,
  type GiftBookingReason,
  type GiftPassReason,
  type MessageReason,
} from "@/lib/gifts/rules";
import { generateGiftToken, hashGiftToken } from "@/lib/gifts/token";
import { transferBooking, transferPass, type TransferFail } from "@/lib/gifts/transfer";

/**
 * Подарок билета и абонемента (слайс HR, ТЗ «Занятия», путь клиента 4).
 *
 * Калитка спрашивается **в самом действии**, а не только на экране: серверное действие
 * вызывается прямым запросом (дыра, которую живой прогон BA нашёл у `startMfaEnrollment`).
 * Новых прав слайс не заводит — дарит владелец (правило BE).
 */
type Base = "unauth" | "not_found" | "already_gifted" | "recipient_unknown" | "self_gift" | "too_many_today";

async function viewer(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

/**
 * Адресат: ник, адрес почты или ничего (просто ссылка). Разбор — тот же, которым страница
 * сброса пароля принимает «имя входа наравне с адресом»: второго правила для той же по
 * смыслу строки не заводим (болезнь AU).
 *
 * Названный **ник** закрепляет подарок за человеком: чужой его не примет. Названная **почта**
 * — только адрес письма: учётной записи у получателя может не быть вовсе («или
 * регистрируется» — ТЗ), и требовать её значило бы закрыть половину подарков.
 */
async function resolveRecipient(
  raw: string,
  giverUserId: string,
): Promise<
  | { ok: true; userId: string | null; email: string | null }
  | { ok: false; reason: "recipient_unknown" | "self_gift" }
> {
  const value = raw.trim();
  if (!value) return { ok: true, userId: null, email: null };
  const parsed = parseResetIdentifier(value);
  if (!parsed) return { ok: false, reason: "recipient_unknown" };

  if (parsed.kind === "username") {
    const user = await prisma.user.findUnique({ where: { username: parsed.value }, select: { id: true } });
    if (!user) return { ok: false, reason: "recipient_unknown" };
    if (user.id === giverUserId) return { ok: false, reason: "self_gift" };
    return { ok: true, userId: user.id, email: null };
  }

  const user = await prisma.user.findFirst({ where: { email: parsed.value }, select: { id: true } });
  if (user?.id === giverUserId) return { ok: false, reason: "self_gift" };
  return { ok: true, userId: user?.id ?? null, email: parsed.value };
}

/** Счёт до работы: иначе потолок узнаётся после того, как письмо уже ушло. */
async function tooManyToday(userId: string, now: Date): Promise<boolean> {
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const count = await prisma.gift.count({ where: { giverUserId: userId, createdAt: { gte: since } } });
  return count >= GIFTS_PER_DAY;
}

export type GiftInput = {
  recipient: string;
  message: string;
  hideGiver: boolean;
};

export type GiftBookingFail = Base | GiftBookingReason | MessageReason;

/** Подарить билет на занятие. */
export async function giftBooking(
  bookingId: string,
  input: GiftInput,
): Promise<{ ok: true; token: string } | { ok: false; reason: GiftBookingFail }> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };

  const booking = await prisma.classBooking.findUnique({
    where: { id: bookingId },
    select: {
      id: true,
      userId: true,
      status: true,
      markedAt: true,
      slot: { select: { startsAt: true, status: true } },
      passVisit: { where: { revertedAt: null }, select: { id: true }, take: 1 },
    },
  });
  if (!booking || booking.userId !== userId) return { ok: false, reason: "not_found" };

  const now = new Date();
  const allowed = giftableBooking(
    {
      status: booking.status,
      slotStartsAt: booking.slot.startsAt,
      slotCancelled: booking.slot.status === "CANCELLED",
      markedAt: booking.markedAt,
      coveredByPass: booking.passVisit.length > 0,
    },
    now,
  );
  if (!allowed.ok) return { ok: false, reason: allowed.reason };

  const message = parseGiftMessage(input.message);
  if (!message.ok) return { ok: false, reason: message.reason };

  const recipient = await resolveRecipient(input.recipient, userId);
  if (!recipient.ok) return { ok: false, reason: recipient.reason };

  if (await hasOpenGift({ bookingId }, now)) return { ok: false, reason: "already_gifted" };
  if (await tooManyToday(userId, now)) return { ok: false, reason: "too_many_today" };

  const token = generateGiftToken();
  const gift = await prisma.gift.create({
    data: {
      kind: "CLASS_BOOKING",
      bookingId,
      giverUserId: userId,
      recipientUserId: recipient.userId,
      recipientEmail: recipient.email,
      message: message.value,
      hideGiver: input.hideGiver,
      tokenHash: hashGiftToken(token),
      expiresAt: giftExpiry(now, booking.slot.startsAt),
    },
    select: { id: true },
  });

  void announceGift(gift.id, recipient, token, userId).catch(() => {});
  revalidatePath("/[locale]/cabinet/classes", "page");
  return { ok: true, token };
}

export type GiftPassFail = Base | GiftPassReason | MessageReason;

/** Подарить абонемент. */
export async function giftPass(
  passId: string,
  input: GiftInput,
): Promise<{ ok: true; token: string } | { ok: false; reason: GiftPassFail }> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };

  const pass = await prisma.pass.findUnique({
    where: { id: passId },
    select: {
      id: true,
      holderUserId: true,
      status: true,
      usedVisits: true,
      expiresAt: true,
      product: { select: { attributes: true, parent: { select: { attributes: true } } } },
    },
  });
  if (!pass || pass.holderUserId !== userId) return { ok: false, reason: "not_found" };

  const now = new Date();
  const allowed = giftablePass(
    {
      status: pass.status,
      holderUserId: pass.holderUserId,
      usedVisits: pass.usedVisits,
      expiresAt: pass.expiresAt,
      // Заявление продавца в характеристиках паспорта (шаблон DG, разбор DJ): «нет» — значит
      // абонемент не передаётся, и мы это уважаем.
      transferable:
        attrValueOf(pickAttributes(pass.product.attributes, pass.product.parent?.attributes), "transferable") !==
        "no",
    },
    now,
  );
  if (!allowed.ok) return { ok: false, reason: allowed.reason };

  const message = parseGiftMessage(input.message);
  if (!message.ok) return { ok: false, reason: message.reason };

  const recipient = await resolveRecipient(input.recipient, userId);
  if (!recipient.ok) return { ok: false, reason: recipient.reason };

  if (await hasOpenGift({ passId }, now)) return { ok: false, reason: "already_gifted" };
  if (await tooManyToday(userId, now)) return { ok: false, reason: "too_many_today" };

  const token = generateGiftToken();
  const gift = await prisma.gift.create({
    data: {
      kind: "PASS",
      passId,
      giverUserId: userId,
      recipientUserId: recipient.userId,
      recipientEmail: recipient.email,
      message: message.value,
      hideGiver: input.hideGiver,
      tokenHash: hashGiftToken(token),
      expiresAt: giftExpiry(now, null),
    },
    select: { id: true },
  });

  void announceGift(gift.id, recipient, token, userId).catch(() => {});
  revalidatePath("/[locale]/cabinet/passes", "page");
  return { ok: true, token };
}

/** Отозвать подарок, пока он не принят. Строка остаётся: кому и когда предлагали — факт. */
export async function cancelGift(
  giftId: string,
): Promise<{ ok: true } | { ok: false; reason: "unauth" | "not_found" | "accepted" }> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };

  const gift = await prisma.gift.findUnique({
    where: { id: giftId },
    select: { giverUserId: true, acceptedAt: true },
  });
  if (!gift || gift.giverUserId !== userId) return { ok: false, reason: "not_found" };
  if (gift.acceptedAt) return { ok: false, reason: "accepted" };

  const done = await prisma.gift.updateMany({
    where: { id: giftId, giverUserId: userId, acceptedAt: null, cancelledAt: null },
    data: { cancelledAt: new Date() },
  });
  if (done.count === 0) return { ok: false, reason: "accepted" };

  revalidatePath("/[locale]/cabinet/classes", "page");
  revalidatePath("/[locale]/cabinet/passes", "page");
  return { ok: true };
}

export type AcceptFail = "unauth" | "not_found" | AcceptReason | TransferFail;

/** Откат транзакции возможен только исключением — отсюда свой класс отказа. */
class GiftTransferError extends Error {
  constructor(readonly reason: TransferFail) {
    super(reason);
  }
}

/**
 * Принять подарок — **нажатием**, а не открытием страницы (дословно правило GI): `GET`
 * обязан быть безопасным, а префетч браузера и случайный переход сожгли бы подарок, не
 * спросив человека.
 */
export async function acceptGift(
  token: string,
): Promise<{ ok: true; kind: "CLASS_BOOKING" | "PASS"; bookingId: string | null; passId: string | null } | { ok: false; reason: AcceptFail }> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };

  const gift = await prisma.gift.findUnique({
    where: { tokenHash: hashGiftToken(token) },
    select: {
      id: true,
      kind: true,
      bookingId: true,
      passId: true,
      giverUserId: true,
      recipientUserId: true,
      expiresAt: true,
      acceptedAt: true,
      cancelledAt: true,
    },
  });
  if (!gift) return { ok: false, reason: "not_found" };

  const now = new Date();
  const allowed = acceptAllowed(gift, userId, now);
  if (!allowed.ok) return { ok: false, reason: allowed.reason };

  // Передача владения и отметка о принятии — одной транзакцией: иначе бывает подарок,
  // помеченный принятым, у которого владелец не сменился.
  //
  // Отказ бросается исключением, а **не возвращается**: `$transaction` откатывает только
  // при исключении, а возвращённое значение коммитит. Живой прогон это и поймал — подарок
  // помечался принятым, передача отвечала `already_booked`, и чужой подарок сгорал, не
  // достигнув получателя.
  try {
    await prisma.$transaction(async (tx) => {
      // Гонку двух принятий снимает условный `updateMany` по `acceptedAt: null` (приём
      // приглашения в команду фазы 10 и активации абонемента DJ).
      const taken = await tx.gift.updateMany({
        where: { id: gift.id, acceptedAt: null, cancelledAt: null, expiresAt: { gt: now } },
        data: { acceptedAt: now, acceptedByUserId: userId },
      });
      if (taken.count === 0) throw new GiftTransferError("taken");

      const moved =
        gift.kind === "CLASS_BOOKING" && gift.bookingId
          ? await transferBooking(tx, gift.bookingId, gift.giverUserId, userId)
          : gift.kind === "PASS" && gift.passId
            ? await transferPass(tx, gift.passId, gift.giverUserId, userId)
            : ({ ok: false, reason: "taken" } as const);
      if (!moved.ok) throw new GiftTransferError(moved.reason);
    });
  } catch (e) {
    if (e instanceof GiftTransferError) return { ok: false, reason: e.reason };
    throw e;
  }

  void notifyGiftAccepted(gift.id, gift.giverUserId, userId).catch(() => {});
  revalidatePath("/[locale]/cabinet/classes", "page");
  revalidatePath("/[locale]/cabinet/passes", "page");
  return { ok: true, kind: gift.kind, bookingId: gift.bookingId, passId: gift.passId };
}

/**
 * Как получатель узнаёт о подарке: есть учётная запись — вестью в ленту и каналами (GH),
 * иначе письмом на названный дарителем адрес.
 *
 * Письмо на **непроверенный** ящик обычно спам (правила AT и BG), и здесь оно законно
 * ровно потому, что адрес назвал живой человек своему другу и под своим потолком суток.
 * Ссылку кладём **только** в письмо и в ленту адресата: ссылкой её раздаёт сам даритель.
 */
async function announceGift(
  giftId: string,
  recipient: { userId: string | null; email: string | null },
  token: string,
  giverUserId: string,
): Promise<void> {
  if (recipient.userId) {
    await notifyGiftOffered(giftId, recipient.userId, token);
    return;
  }
  if (!recipient.email) return;

  // Язык письма — язык кабинета **дарителя**: о получателе мы не знаем ничего, а даритель
  // пишет другу на том языке, на котором с ним говорит (прецедент письма сброса пароля —
  // там язык известен по кабинету получателя, тут его нет вовсе).
  const [giver, gift] = await Promise.all([
    prisma.user.findUnique({
      where: { id: giverUserId },
      select: { preferredLocale: true, firstName: true, lastName: true, name: true, username: true },
    }),
    prisma.gift.findUnique({
      where: { id: giftId },
      select: {
        hideGiver: true,
        booking: { select: { slot: { select: { product: { select: { name: true } } } } } },
        pass: { select: { product: { select: { name: true } } } },
      },
    }),
  ]);
  if (!gift) return;
  const locale = pickLocale(giver?.preferredLocale);
  const title = gift.booking?.slot.product.name ?? gift.pass?.product.name ?? "";
  const who = gift.hideGiver
    ? ""
    : [giver?.firstName, giver?.lastName].filter(Boolean).join(" ") ||
      giver?.name ||
      (giver?.username ? `@${giver.username}` : "");
  const key = who ? "notify.gift.offered" : "notify.gift.offeredAnon";
  const subject = await rawMessage(locale, `${key}.subject`, { title, giver: who });
  const body = await rawMessage(locale, `${key}.text`, { title, giver: who });
  await sendEmail({
    to: recipient.email,
    subject,
    text: `${body}\n${giftUrl(locale, token)}`,
  });
}

/** Весть адресату — на языке **его** кабинета (правило AO, дверь HG). */
async function notifyGiftOffered(giftId: string, recipientUserId: string, token: string): Promise<void> {
  const gift = await prisma.gift.findUnique({
    where: { id: giftId },
    select: {
      hideGiver: true,
      giver: { select: { firstName: true, lastName: true, name: true, username: true } },
      booking: { select: { slot: { select: { product: { select: { name: true } } } } } },
      pass: { select: { product: { select: { name: true } } } },
    },
  });
  if (!gift) return;
  const title = gift.booking?.slot.product.name ?? gift.pass?.product.name ?? "";
  const giver = gift.hideGiver
    ? ""
    : [gift.giver.firstName, gift.giver.lastName].filter(Boolean).join(" ") ||
      gift.giver.name ||
      (gift.giver.username ? `@${gift.giver.username}` : "");
  await notifyInUserLocale({
    userId: recipientUserId,
    // Подарок — покупка, а не реклама: тихие часы и дневной предел человека его не
    // гасят лишь у срочного, а он не срочный (решение GH).
    source: "orders",
    key: giver ? "notify.gift.offered" : "notify.gift.offeredAnon",
    vars: { title, giver },
    path: `/gift/${token}`,
  });
}

/** Весть дарителю: подарок принят. Имя принявшего называем — он сам его открыл нажатием. */
async function notifyGiftAccepted(giftId: string, giverUserId: string, byUserId: string): Promise<void> {
  const [gift, taker] = await Promise.all([
    prisma.gift.findUnique({
      where: { id: giftId },
      select: {
        booking: { select: { slot: { select: { product: { select: { name: true } } } } } },
        pass: { select: { product: { select: { name: true } } } },
      },
    }),
    prisma.user.findUnique({ where: { id: byUserId }, select: { username: true } }),
  ]);
  if (!gift) return;
  const title = gift.booking?.slot.product.name ?? gift.pass?.product.name ?? "";
  await notifyInUserLocale({
    userId: giverUserId,
    source: "orders",
    key: "notify.gift.accepted",
    vars: { title, who: taker?.username ? `@${taker.username}` : "" },
  });
}
