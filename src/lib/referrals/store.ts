/**
 * Реферальные ссылки: запись и чтение (слайс GI). Правила живут в `rules.ts` и сюда не
 * переезжают — здесь только то, что требует базы.
 */
import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { offerVisible } from "@/lib/products/offers-rules";
import {
  REFERRAL_CODE_LENGTH,
  REFERRAL_LINKS_PER_DAY,
  effectiveReferral,
  linkExpiry,
  referralLive,
  type ReferralSource,
} from "@/lib/referrals/rules";

/** Без похожих знаков: ссылку иногда диктуют голосом, хотя обычно пересылают. */
const ALPHABET = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateReferralCode(): string {
  const bytes = randomBytes(REFERRAL_CODE_LENGTH);
  let out = "";
  for (let i = 0; i < REFERRAL_CODE_LENGTH; i += 1) out += ALPHABET[bytes[i]! % ALPHABET.length];
  return out;
}

export type CreateLinkReason =
  | "not_found"
  | "no_program"
  | "too_many"
  | "own_company";

export type CreatedLink = {
  code: string;
  percent: number;
  source: ReferralSource;
  expiresAt: Date;
  productName: string;
};

/**
 * Завести ссылку на пару «паспорт × продавец».
 *
 * Ставку считает **сервер** из базы: число, присланное браузером, было бы обещанием,
 * которого продавец не давал (приём FU, где сумма заказа берётся из базы, а не из тела
 * запроса).
 */
export async function createReferralLink(input: {
  recommenderUserId: string;
  productId: string;
  companyId: string;
  now?: Date;
}): Promise<{ ok: true; link: CreatedLink } | { ok: false; reason: CreateLinkReason }> {
  const now = input.now ?? new Date();
  const offer = await prisma.productOffer.findUnique({
    where: { companyId_productId: { companyId: input.companyId, productId: input.productId } },
    select: {
      id: true,
      status: true,
      recallHoldAt: true,
      accessRevokedAt: true,
      exportHoldAt: true,
      licenseHoldAt: true,
      referralPercent: true,
      company: {
        select: {
          status: true,
          suspendedAt: true,
          deletedAt: true,
          members: { where: { userId: input.recommenderUserId }, select: { id: true } },
        },
      },
      product: {
        select: {
          id: true,
          name: true,
          publishedAt: true,
          suspendedAt: true,
          deletedAt: true,
          mergedIntoId: true,
          referralPercent: true,
        },
      },
    },
  });
  if (!offer) return { ok: false, reason: "not_found" };
  // Рекомендуют то, что снаружи видно: чёрновой паспорт и снятое надзором предприятие
  // ссылки не получают (та же видимость, что у цены).
  if (!offerVisible(offer, offer.company, offer.product)) return { ok: false, reason: "not_found" };

  const rate = effectiveReferral({
    offer: offer.referralPercent === null ? null : Number(offer.referralPercent),
    passport: offer.product.referralPercent === null ? null : Number(offer.product.referralPercent),
  });
  // Нет ставки — нет и программы: кнопка на карточке не рисуется вовсе, а прямой вызов
  // действия отвечает словами (дыра BA: серверное действие зовут запросом).
  if (!rate) return { ok: false, reason: "no_program" };

  // Свой же магазин: рекомендовать собственный товар и купить его по своей ссылке —
  // накрутка в чистом виде. Покупку по своей ссылке правило `claimVerdict` не пустит и
  // так, но обещать ссылку, которой нельзя воспользоваться, незачем (правило BI).
  if (offer.company.members.length > 0) return { ok: false, reason: "own_company" };

  const since = new Date(now.getTime() - 86_400_000);
  const made = await prisma.referralLink.count({
    where: { recommenderUserId: input.recommenderUserId, createdAt: { gte: since } },
  });
  // Счёт до работы: потолок, посчитанный после записи, пропускал бы лишнюю строку
  // (приём `DAILY_MOVEMENTS` в BC).
  if (made >= REFERRAL_LINKS_PER_DAY) return { ok: false, reason: "too_many" };

  const code = generateReferralCode();
  const expiresAt = linkExpiry(now);
  await prisma.referralLink.create({
    data: {
      code,
      recommenderUserId: input.recommenderUserId,
      productId: offer.product.id,
      companyId: input.companyId,
      offerId: offer.id,
      rewardPercent: new Prisma.Decimal(rate.percent.toFixed(2)),
      createdAt: now,
      expiresAt,
    },
  });
  return {
    ok: true,
    link: { code, percent: rate.percent, source: rate.source, expiresAt, productName: offer.product.name },
  };
}

export const LINK_SELECT = {
  id: true,
  code: true,
  recommenderUserId: true,
  productId: true,
  companyId: true,
  rewardPercent: true,
  createdAt: true,
  expiresAt: true,
  claimedByUserId: true,
  claimedAt: true,
  purchaseKind: true,
  purchaseId: true,
  purchasedAt: true,
  purchaseAmount: true,
  rewardAmount: true,
  currency: true,
  holdUntil: true,
  cancelledAt: true,
  cancelReason: true,
} as const;

/** Ссылка по коду вместе с тем, что нужно её странице. */
export async function readLinkByCode(code: string) {
  return prisma.referralLink.findUnique({
    where: { code },
    select: {
      ...LINK_SELECT,
      recommender: { select: { id: true, username: true, name: true, image: true } },
      company: { select: { id: true, displayName: true, status: true, suspendedAt: true, deletedAt: true } },
      product: {
        select: {
          id: true,
          slug: true,
          name: true,
          publishedAt: true,
          suspendedAt: true,
          deletedAt: true,
          mergedIntoId: true,
          photos: true,
        },
      },
    },
  });
}

/** Есть ли у человека другая живая закреплённая ссылка на этот же паспорт. */
export async function boundElsewhere(input: {
  userId: string;
  productId: string;
  exceptId: string;
  now: Date;
}): Promise<boolean> {
  const rows = await prisma.referralLink.findMany({
    where: {
      claimedByUserId: input.userId,
      productId: input.productId,
      id: { not: input.exceptId },
      cancelledAt: null,
    },
    select: { expiresAt: true, claimedAt: true, purchasedAt: true, holdUntil: true, cancelledAt: true },
  });
  // Живой считается и ссылка с уже засчитанной покупкой: вторая рекомендация той же вещи
  // тому же человеку не засчитывается никогда (ТЗ: «вторая ссылка не срабатывает»).
  return rows.some((r) => referralLive(r, input.now) || r.purchasedAt !== null);
}

/**
 * Метка «Рекомендует @ник» на карточке позиции: живая закреплённая ссылка этого
 * человека на этот паспорт. Покупка уже засчитана — метку не показываем: обещание
 * сработало, и напоминать о нём покупателю незачем.
 */
export async function activeClaim(userId: string, productId: string, now = new Date()) {
  const rows = await prisma.referralLink.findMany({
    where: { claimedByUserId: userId, productId, purchasedAt: null, cancelledAt: null, expiresAt: { gt: now } },
    orderBy: { claimedAt: "asc" },
    take: 1,
    select: {
      code: true,
      expiresAt: true,
      companyId: true,
      recommender: { select: { id: true, username: true, name: true, image: true } },
    },
  });
  return rows[0] ?? null;
}

/** «Мои рекомендации»: всё, что человек создал, новыми вперёд. */
export async function readMyLinks(userId: string, limit = 100) {
  return prisma.referralLink.findMany({
    where: { recommenderUserId: userId },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      ...LINK_SELECT,
      claimedBy: { select: { username: true } },
      company: { select: { displayName: true } },
      product: { select: { slug: true, name: true } },
    },
  });
}

/** Сколько живых ссылок у человека — число на плитке кабинета. */
export async function countLiveLinks(userId: string, now = new Date()): Promise<number> {
  return prisma.referralLink.count({
    where: {
      recommenderUserId: userId,
      cancelledAt: null,
      OR: [{ purchasedAt: { not: null } }, { expiresAt: { gt: now } }],
    },
  });
}
