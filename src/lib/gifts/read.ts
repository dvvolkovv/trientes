/**
 * Выборки подарков (слайс HR). Одна сборка на три поверхности — карточка билета в кабинете,
 * карточка абонемента и страница принятия: вторая сборка одного и того же в этом проекте уже
 * расходилась с первой (живой прогон BX).
 */
import { prisma } from "@/lib/prisma";
import { giftState, type GiftState } from "@/lib/gifts/rules";

export type GiftSubject = {
  kind: "CLASS_BOOKING" | "PASS";
  /** Название занятия или абонемента — то, что увидит получатель. */
  title: string;
  companyName: string;
  /** Занятие: начало и пояс; абонемент: пусто. */
  startsAt: Date | null;
  timezone: string | null;
  placeName: string | null;
  /** Оплата на входе: получателю надо знать, что он доплатит у двери (слайс FZ). */
  dueAmount: string | null;
  dueCurrency: string | null;
  /** Абонемент: сколько посещений и до какого числа. */
  totalVisits: number | null;
  expiresAt: Date | null;
};

export type GiftView = {
  id: string;
  state: GiftState;
  kind: "CLASS_BOOKING" | "PASS";
  bookingId: string | null;
  passId: string | null;
  giverUserId: string;
  /** Имя дарителя — только если он сам того захотел (ТЗ); иначе null и своя строка на экране. */
  giverName: string | null;
  recipientUserId: string | null;
  recipientUsername: string | null;
  recipientEmail: string | null;
  message: string | null;
  hideGiver: boolean;
  expiresAt: Date;
  acceptedAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  subject: GiftSubject | null;
};

const GIFT_SELECT = {
  id: true,
  kind: true,
  bookingId: true,
  passId: true,
  giverUserId: true,
  recipientUserId: true,
  recipientEmail: true,
  message: true,
  hideGiver: true,
  expiresAt: true,
  acceptedAt: true,
  cancelledAt: true,
  createdAt: true,
  giver: { select: { firstName: true, lastName: true, name: true, username: true } },
  recipient: { select: { username: true } },
  booking: {
    select: {
      payMethod: true,
      payAmount: true,
      payCurrency: true,
      paidAt: true,
      slot: {
        select: {
          startsAt: true,
          timezone: true,
          online: true,
          point: { select: { name: true, city: true } },
          product: { select: { name: true } },
          company: { select: { displayName: true, legalName: true } },
        },
      },
    },
  },
  pass: {
    select: {
      totalVisits: true,
      expiresAt: true,
      product: { select: { name: true } },
      company: { select: { displayName: true, legalName: true } },
    },
  },
} as const;

type RawGift = NonNullable<Awaited<ReturnType<typeof prisma.gift.findFirst<{ select: typeof GIFT_SELECT }>>>>;

function personName(p: { firstName: string | null; lastName: string | null; name: string | null; username: string | null } | null): string | null {
  if (!p) return null;
  const full = [p.firstName, p.lastName].filter(Boolean).join(" ").trim();
  if (full) return full;
  if (p.name) return p.name;
  return p.username ? `@${p.username}` : null;
}

function buildView(raw: RawGift, now: Date): GiftView {
  const subject: GiftSubject | null = raw.booking
    ? {
        kind: "CLASS_BOOKING",
        title: raw.booking.slot.product.name,
        companyName: raw.booking.slot.company.displayName || raw.booking.slot.company.legalName,
        startsAt: raw.booking.slot.startsAt,
        timezone: raw.booking.slot.timezone,
        placeName: raw.booking.slot.online
          ? null
          : [raw.booking.slot.point?.name, raw.booking.slot.point?.city].filter(Boolean).join(", ") || null,
        // Доплата у двери есть, только пока оплата не подтверждена (FZ).
        dueAmount:
          !raw.booking.paidAt && raw.booking.payAmount ? raw.booking.payAmount.toFixed(2) : null,
        dueCurrency: !raw.booking.paidAt && raw.booking.payAmount ? raw.booking.payCurrency : null,
        totalVisits: null,
        expiresAt: null,
      }
    : raw.pass
      ? {
          kind: "PASS",
          title: raw.pass.product.name,
          companyName: raw.pass.company.displayName || raw.pass.company.legalName,
          startsAt: null,
          timezone: null,
          placeName: null,
          dueAmount: null,
          dueCurrency: null,
          totalVisits: raw.pass.totalVisits,
          expiresAt: raw.pass.expiresAt,
        }
      : null;

  return {
    id: raw.id,
    state: giftState(raw, now),
    kind: raw.kind,
    bookingId: raw.bookingId,
    passId: raw.passId,
    giverUserId: raw.giverUserId,
    giverName: raw.hideGiver ? null : personName(raw.giver),
    recipientUserId: raw.recipientUserId,
    recipientUsername: raw.recipient?.username ?? null,
    recipientEmail: raw.recipientEmail,
    message: raw.message,
    hideGiver: raw.hideGiver,
    expiresAt: raw.expiresAt,
    acceptedAt: raw.acceptedAt,
    cancelledAt: raw.cancelledAt,
    createdAt: raw.createdAt,
    subject,
  };
}

/** Страница принятия: читает предъявитель, поэтому по хэшу ссылки. */
export async function readGiftByToken(tokenHash: string, now = new Date()): Promise<GiftView | null> {
  const raw = await prisma.gift.findUnique({ where: { tokenHash }, select: GIFT_SELECT });
  return raw ? buildView(raw, now) : null;
}

/**
 * Живой подарок объекта — один (`giftBlocked`): два означали бы, что принявших двое, а место
 * одно. Читается одним запросом на страницу кабинета.
 */
export async function readOpenGifts(
  bookingIds: readonly string[],
  passIds: readonly string[],
  now = new Date(),
): Promise<Map<string, GiftView>> {
  if (bookingIds.length === 0 && passIds.length === 0) return new Map();
  const rows = await prisma.gift.findMany({
    where: {
      acceptedAt: null,
      cancelledAt: null,
      expiresAt: { gt: now },
      OR: [
        ...(bookingIds.length ? [{ bookingId: { in: [...bookingIds] } }] : []),
        ...(passIds.length ? [{ passId: { in: [...passIds] } }] : []),
      ],
    },
    select: GIFT_SELECT,
    orderBy: { createdAt: "desc" },
  });
  const out = new Map<string, GiftView>();
  for (const raw of rows) {
    const key = raw.bookingId ?? raw.passId;
    if (key && !out.has(key)) out.set(key, buildView(raw, now));
  }
  return out;
}

/** Живой подарок у этого объекта есть? Калитка «один на объект» в самом действии. */
export async function hasOpenGift(
  where: { bookingId?: string; passId?: string },
  now = new Date(),
): Promise<boolean> {
  const count = await prisma.gift.count({
    where: { ...where, acceptedAt: null, cancelledAt: null, expiresAt: { gt: now } },
  });
  return count > 0;
}
