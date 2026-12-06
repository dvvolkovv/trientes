/**
 * Выборки расписания занятий (слайс DI). Правило видимости одно — `offerVisible` плюс
 * `PUBLIC_COMPANY`: публичное расписание не должно называть продавца, которого на
 * витрине нет (то же, что в «где взять»).
 */
import { prisma } from "@/lib/prisma";
import { PUBLIC_COMPANY } from "@/lib/company-visibility";
import { VISIBLE_PRODUCT } from "@/lib/products/read";
import { SELLABLE_OFFER, offerVisible } from "@/lib/products/offers-rules";
import { companyMarkVisible } from "@/lib/specialists/company-link";
import { PUBLIC_SLOTS_SHOWN, seatsLeft } from "@/lib/classes/rules";

export type PublicSlot = {
  id: string;
  offerId: string;
  companyId: string;
  companyName: string;
  logoUrl: string | null;
  price: number;
  currency: string;
  unit: string;
  startsAt: Date;
  endsAt: Date;
  timezone: string;
  capacity: number;
  seatsLeft: number;
  online: boolean;
  placeName: string | null;
  placeCity: string | null;
  pointId: string | null;
  /**
   * Инструктор назван покупателю только при двух согласиях (`companyMarkVisible`, DD):
   * имя человека на публичной странице — публикация его имени, и одного решения
   * предприятия тут мало.
   */
  instructorName: string | null;
  instructorUsername: string | null;
  note: string | null;
};

const SLOT_SELECT = {
  id: true,
  offerId: true,
  companyId: true,
  startsAt: true,
  endsAt: true,
  timezone: true,
  capacity: true,
  bookedSeats: true,
  online: true,
  note: true,
  status: true,
  instructorUserId: true,
  point: { select: { id: true, name: true, city: true, status: true, suspendedAt: true, deletedAt: true } },
  instructor: {
    select: {
      id: true,
      name: true,
      username: true,
      specialistProfile: { select: { enabled: true } },
    },
  },
  offer: {
    select: {
      price: true,
      currency: true,
      unit: true,
      status: true,
      recallHoldAt: true,
      company: {
        select: {
          id: true,
          displayName: true,
          logoUrl: true,
          status: true,
          suspendedAt: true,
          deletedAt: true,
        },
      },
      product: {
        select: { publishedAt: true, suspendedAt: true, deletedAt: true, mergedIntoId: true },
      },
    },
  },
} as const;

/**
 * Публичное расписание паспорта: ближайшие занятия всех продавцов этой позиции.
 *
 * Отмеченные «может работать от имени компании» члены читаются одним запросом на всех
 * продавцов, а не запросом на слот: у студии расписание на месяц это сотня строк.
 */
export async function readProductSchedule(
  productId: string,
  take: number = PUBLIC_SLOTS_SHOWN,
): Promise<{ slots: PublicSlot[]; more: number }> {
  const now = new Date();
  const where = {
    productId,
    status: "SCHEDULED" as const,
    startsAt: { gt: now },
    offer: { ...SELLABLE_OFFER, company: { ...PUBLIC_COMPANY }, product: { ...VISIBLE_PRODUCT } },
    // Зал — часть условия, а не только фильтр в коде ниже: иначе `count` считает и те
    // занятия, которые список выбросит, и страница говорит «занятий нет» вместе с «ещё
    // одно впереди» (поймано живым прогоном DJ). Правило по-прежнему живёт в коде, а
    // условие запроса — его ускорение (приём `offerVisible` в BC).
    OR: [
      { online: true },
      { point: { status: "APPROVED" as const, suspendedAt: null, deletedAt: null } },
    ],
  };
  const [rows, total] = await Promise.all([
    prisma.classSlot.findMany({ where, orderBy: [{ startsAt: "asc" }], take, select: SLOT_SELECT }),
    prisma.classSlot.count({ where }),
  ]);

  const instructorIds = rows.map((r) => r.instructorUserId).filter((id): id is string => Boolean(id));
  const marks = instructorIds.length
    ? await prisma.companyMember.findMany({
        where: { userId: { in: instructorIds }, companyId: { in: rows.map((r) => r.companyId) } },
        select: { userId: true, companyId: true, canActForCompany: true },
      })
    : [];
  const markOf = new Map(marks.map((m) => [`${m.companyId}:${m.userId}`, m.canActForCompany]));

  const slots = rows
    .filter((r) => offerVisible(r.offer, r.offer.company, r.offer.product))
    // Зал, снятый надзором или удалённый, занятие не представляет: место названо было бы
    // ложно, а молчать о месте нельзя — человеку надо прийти.
    .filter((r) => r.online || (r.point && !r.point.suspendedAt && !r.point.deletedAt && r.point.status === "APPROVED"))
    .map((r) => {
      // Имя названо при двух согласиях: человек включил профиль специалиста, а
      // предприятие — «может работать от имени компании» (DD). Предприятие здесь уже
      // публичное: таким его отобрал запрос.
      const named =
        Boolean(r.instructor?.specialistProfile?.enabled) &&
        companyMarkVisible({
          canActForCompany: markOf.get(`${r.companyId}:${r.instructor?.id}`) ?? false,
          companyPublic: true,
        });
      return {
        id: r.id,
        offerId: r.offerId,
        companyId: r.companyId,
        companyName: r.offer.company.displayName,
        logoUrl: r.offer.company.logoUrl,
        price: Number(r.offer.price),
        currency: r.offer.currency,
        unit: r.offer.unit,
        startsAt: r.startsAt,
        endsAt: r.endsAt,
        timezone: r.timezone,
        capacity: r.capacity,
        seatsLeft: seatsLeft(r),
        online: r.online,
        placeName: r.point?.name ?? null,
        placeCity: r.point?.city ?? null,
        pointId: r.point?.id ?? null,
        instructorName: named ? (r.instructor?.name ?? r.instructor?.username ?? null) : null,
        instructorUsername: named ? (r.instructor?.username ?? null) : null,
        note: r.note,
      };
    });

  return { slots, more: Math.max(0, total - slots.length) };
}

export type CabinetSlot = {
  id: string;
  productId: string;
  productName: string;
  productSlug: string;
  startsAt: Date;
  endsAt: Date;
  timezone: string;
  capacity: number;
  bookedSeats: number;
  status: "SCHEDULED" | "CANCELLED";
  cancelReason: string | null;
  online: boolean;
  pointId: string | null;
  placeName: string | null;
  instructorUserId: string | null;
  instructorName: string | null;
  note: string | null;
};

/**
 * Расписание предприятия в кабинете.
 *
 * `scope` — участок по точкам (BE): слот в чужом зале сотруднику участка не виден. При
 * `onlyMine` показываются только слоты этого человека — так расписание видит инструктор
 * без права `classes` (правило BF «без уровня видно и ведётся только своё»).
 */
export async function readCompanySchedule(
  companyId: string,
  opts: { scope: readonly string[]; onlyMineUserId?: string | null; from?: Date; take?: number },
): Promise<CabinetSlot[]> {
  const rows = await prisma.classSlot.findMany({
    where: {
      companyId,
      startsAt: { gte: opts.from ?? new Date(Date.now() - 24 * 3600 * 1000) },
      ...(opts.onlyMineUserId ? { instructorUserId: opts.onlyMineUserId } : {}),
      ...(opts.scope.length > 0 ? { pointId: { in: [...opts.scope] } } : {}),
    },
    orderBy: [{ startsAt: "asc" }],
    take: opts.take ?? 100,
    select: {
      id: true,
      productId: true,
      startsAt: true,
      endsAt: true,
      timezone: true,
      capacity: true,
      bookedSeats: true,
      status: true,
      cancelReason: true,
      online: true,
      note: true,
      point: { select: { id: true, name: true } },
      instructor: { select: { id: true, name: true, username: true } },
      product: { select: { name: true, slug: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    productId: r.productId,
    productName: r.product.name,
    productSlug: r.product.slug,
    startsAt: r.startsAt,
    endsAt: r.endsAt,
    timezone: r.timezone,
    capacity: r.capacity,
    bookedSeats: r.bookedSeats,
    status: r.status,
    cancelReason: r.cancelReason,
    online: r.online,
    pointId: r.point?.id ?? null,
    placeName: r.point?.name ?? null,
    instructorUserId: r.instructor?.id ?? null,
    instructorName: r.instructor?.name ?? r.instructor?.username ?? null,
    note: r.note,
  }));
}

/** Слот с записями — страница слота в кабинете продавца. */
export async function readSlotForCabinet(slotId: string) {
  return prisma.classSlot.findUnique({
    where: { id: slotId },
    select: {
      id: true,
      companyId: true,
      productId: true,
      startsAt: true,
      endsAt: true,
      timezone: true,
      capacity: true,
      bookedSeats: true,
      status: true,
      cancelReason: true,
      online: true,
      note: true,
      instructorUserId: true,
      point: { select: { id: true, name: true, city: true } },
      instructor: { select: { name: true, username: true } },
      product: { select: { name: true, slug: true } },
      bookings: {
        orderBy: [{ createdAt: "asc" }],
        select: {
          id: true,
          status: true,
          createdAt: true,
          markedAt: true,
          cancelledAt: true,
          cancelledBySeller: true,
          user: { select: { id: true, username: true, name: true } },
        },
      },
    },
  });
}

/** Мои записи — кабинет покупателя. Прошедшие видны тоже: это его история. */
export async function readMyBookings(userId: string, take = 50) {
  const rows = await prisma.classBooking.findMany({
    where: { userId },
    orderBy: [{ slot: { startsAt: "desc" } }],
    take,
    select: {
      id: true,
      status: true,
      cancelledBySeller: true,
      slot: {
        select: {
          id: true,
          startsAt: true,
          endsAt: true,
          timezone: true,
          status: true,
          cancelReason: true,
          online: true,
          capacity: true,
          bookedSeats: true,
          point: { select: { id: true, name: true, city: true } },
          product: { select: { name: true, slug: true } },
          offer: {
            select: {
              price: true,
              currency: true,
              company: { select: { id: true, displayName: true, logoUrl: true } },
            },
          },
        },
      },
    },
  });
  return rows;
}

/** Билет по токену: читает тот, у кого ссылка (предъявитель, как копия чека CK). */
export async function readBookingByTicket(hash: string) {
  return prisma.classBooking.findUnique({
    where: { ticketHash: hash },
    select: {
      id: true,
      status: true,
      createdAt: true,
      markedAt: true,
      cancelledBySeller: true,
      user: { select: { id: true, username: true, name: true } },
      slot: {
        select: {
          id: true,
          companyId: true,
          startsAt: true,
          endsAt: true,
          timezone: true,
          status: true,
          cancelReason: true,
          capacity: true,
          bookedSeats: true,
          online: true,
          instructorUserId: true,
          point: { select: { name: true, city: true } },
          product: { select: { name: true, slug: true } },
          offer: { select: { company: { select: { id: true, displayName: true, logoUrl: true } } } },
        },
      },
    },
  });
}
