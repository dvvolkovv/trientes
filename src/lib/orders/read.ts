/**
 * Чтение заказов услуг (слайс DE): список обеих сторон, сам заказ, занятость на
 * карте и рейтинг исполнителя.
 *
 * Одна страница на обе стороны: кто я в заказе, считается из самого заказа, а не
 * выбирается в адресе — две страницы «мои вызовы» и «мои работы» были бы двумя
 * копиями одного экрана, которые разошлись бы по виду (решение DB о нитке).
 */

import { prisma } from "@/lib/prisma";
import { specialistDisplayName } from "@/lib/specialists/read";
import { parseOrderMedia, type OrderMedia } from "@/lib/orders/media";
import {
  canAct,
  parseQuoteLines,
  type OrderAction,
  type OrderSide,
  type OrderStatus,
  type QuoteLine,
} from "@/lib/orders/rules";

const SIDE_USER_SELECT = {
  id: true,
  username: true,
  firstName: true,
  lastName: true,
  name: true,
  image: true,
} as const;

function sideOfOrder(
  order: { specialistUserId: string; customerUserId: string },
  userId: string,
): OrderSide | null {
  if (order.specialistUserId === userId) return "SPECIALIST";
  if (order.customerUserId === userId) return "CUSTOMER";
  return null;
}

export type OrderListRow = {
  id: string;
  number: number;
  side: OrderSide;
  otherName: string;
  otherUsername: string;
  otherAvatar: string | null;
  title: string;
  status: OrderStatus;
  companyName: string | null;
  createdAt: Date;
  /** Сумма подписанных смет: доп. работы складываются с основной (ТЗ). */
  agreedTotal: number | null;
  currency: string | null;
  score: number | null;
};

export async function listOrders(userId: string): Promise<OrderListRow[]> {
  const rows = await prisma.serviceOrder.findMany({
    where: { OR: [{ specialistUserId: userId }, { customerUserId: userId }] },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true,
      number: true,
      specialistUserId: true,
      customerUserId: true,
      title: true,
      status: true,
      companyName: true,
      createdAt: true,
      score: true,
      specialist: { select: SIDE_USER_SELECT },
      customer: { select: SIDE_USER_SELECT },
      quotes: {
        where: { signedAt: { not: null } },
        select: { total: true, currency: true },
      },
    },
  });

  return rows.flatMap((row) => {
    const side = sideOfOrder(row, userId);
    if (!side) return [];
    const other = side === "SPECIALIST" ? row.customer : row.specialist;
    const signed = row.quotes;
    return [
      {
        id: row.id,
        number: row.number,
        side,
        otherName: specialistDisplayName(other) || (other.username ?? ""),
        otherUsername: other.username ?? "",
        otherAvatar: other.image,
        title: row.title,
        status: row.status as OrderStatus,
        companyName: row.companyName,
        createdAt: row.createdAt,
        agreedTotal: signed.length > 0 ? signed.reduce((acc, q) => acc + Number(q.total), 0) : null,
        currency: signed[0]?.currency ?? null,
        score: row.score,
      },
    ];
  });
}

export type OrderQuoteView = {
  id: string;
  version: number;
  currency: string;
  lines: QuoteLine[];
  total: number;
  note: string | null;
  issuedAt: Date;
  signedAt: Date | null;
  declinedAt: Date | null;
  declineReason: string | null;
};

export type OrderTimelineRow = {
  id: string;
  event: string;
  side: OrderSide;
  createdAt: Date;
};

export type OrderView = {
  id: string;
  number: number;
  side: OrderSide;
  status: OrderStatus;
  threadId: string;
  otherName: string;
  otherUsername: string;
  otherAvatar: string | null;
  companyName: string | null;
  companyId: string | null;
  title: string;
  details: string | null;
  address: string | null;
  preferredAt: Date | null;
  createdAt: Date;
  acceptedAt: Date | null;
  declineReason: string | null;
  cancelledAt: Date | null;
  cancelledBy: OrderSide | null;
  cancelReason: string | null;
  surveyAt: Date | null;
  surveyNotes: string | null;
  surveyMedia: OrderMedia[];
  actIssuedAt: Date | null;
  actNotes: string | null;
  actMedia: OrderMedia[];
  actSignedAt: Date | null;
  score: number | null;
  reviewText: string | null;
  reviewMedia: OrderMedia[];
  ratedAt: Date | null;
  quotes: OrderQuoteView[];
  /** Смета, ждущая подписи: она же единственная правимая. */
  pendingQuote: OrderQuoteView | null;
  agreedTotal: number | null;
  agreedCurrency: string | null;
  timeline: OrderTimelineRow[];
  /** Что мне сейчас можно — считает то же правило, что и само действие. */
  can: Record<OrderAction, boolean>;
};

export async function readOrder(id: string, userId: string): Promise<OrderView | null> {
  const row = await prisma.serviceOrder.findUnique({
    where: { id },
    select: {
      id: true,
      number: true,
      specialistUserId: true,
      customerUserId: true,
      threadId: true,
      status: true,
      companyId: true,
      companyName: true,
      title: true,
      details: true,
      address: true,
      preferredAt: true,
      createdAt: true,
      acceptedAt: true,
      declineReason: true,
      cancelledAt: true,
      cancelledBy: true,
      cancelReason: true,
      surveyAt: true,
      surveyNotes: true,
      surveyMedia: true,
      actIssuedAt: true,
      actNotes: true,
      actMedia: true,
      actSignedAt: true,
      score: true,
      reviewText: true,
      reviewMedia: true,
      ratedAt: true,
      specialist: { select: SIDE_USER_SELECT },
      customer: { select: SIDE_USER_SELECT },
      quotes: { orderBy: { version: "asc" } },
      messages: {
        where: { orderEvent: { not: null } },
        orderBy: { createdAt: "asc" },
        select: { id: true, orderEvent: true, side: true, createdAt: true },
      },
    },
  });
  if (!row) return null;
  const side = sideOfOrder(row, userId);
  // Третьей стороны у заказа нет: незваный не читает его вовсе (правило DB).
  if (!side) return null;

  const other = side === "SPECIALIST" ? row.customer : row.specialist;
  const quotes: OrderQuoteView[] = row.quotes.map((q) => ({
    id: q.id,
    version: q.version,
    currency: q.currency,
    lines: parseQuoteLines(q.lines),
    total: Number(q.total),
    note: q.note,
    issuedAt: q.issuedAt,
    signedAt: q.signedAt,
    declinedAt: q.declinedAt,
    declineReason: q.declineReason,
  }));
  const signed = quotes.filter((q) => q.signedAt !== null);
  const pendingQuote = quotes.find((q) => q.signedAt === null && q.declinedAt === null) ?? null;
  const status = row.status as OrderStatus;
  const ctx = {
    hasSurvey: row.surveyAt !== null,
    hasSignedQuote: signed.length > 0,
    rated: row.ratedAt !== null,
  };
  const actions: OrderAction[] = [
    "accept",
    "decline",
    "cancel",
    "survey",
    "quote",
    "sign_quote",
    "decline_quote",
    "act",
    "sign_act",
    "rate",
  ];
  const can = Object.fromEntries(actions.map((a) => [a, canAct(status, a, side, ctx)])) as Record<
    OrderAction,
    boolean
  >;

  return {
    id: row.id,
    number: row.number,
    side,
    status,
    threadId: row.threadId,
    otherName: specialistDisplayName(other) || (other.username ?? ""),
    otherUsername: other.username ?? "",
    otherAvatar: other.image,
    companyName: row.companyName,
    companyId: row.companyId,
    title: row.title,
    details: row.details,
    address: row.address,
    preferredAt: row.preferredAt,
    createdAt: row.createdAt,
    acceptedAt: row.acceptedAt,
    declineReason: row.declineReason,
    cancelledAt: row.cancelledAt,
    cancelledBy: (row.cancelledBy as OrderSide | null) ?? null,
    cancelReason: row.cancelReason,
    surveyAt: row.surveyAt,
    surveyNotes: row.surveyNotes,
    surveyMedia: parseOrderMedia(row.surveyMedia),
    actIssuedAt: row.actIssuedAt,
    actNotes: row.actNotes,
    actMedia: parseOrderMedia(row.actMedia),
    actSignedAt: row.actSignedAt,
    score: row.score,
    reviewText: row.reviewText,
    reviewMedia: parseOrderMedia(row.reviewMedia),
    ratedAt: row.ratedAt,
    quotes,
    pendingQuote,
    agreedTotal: signed.length > 0 ? signed.reduce((acc, q) => acc + q.total, 0) : null,
    agreedCurrency: signed[0]?.currency ?? null,
    timeline: row.messages.map((m) => ({
      id: m.id,
      event: m.orderEvent ?? "",
      side: m.side as OrderSide,
      createdAt: m.createdAt,
    })),
    can,
  };
}
