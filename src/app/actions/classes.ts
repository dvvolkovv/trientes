"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getViewerCompanyById, canEditSection } from "@/lib/business";
import { pointScopeAllows } from "@/lib/company-team/permissions";
import { logCompanyAction } from "@/lib/company-team/journal";
import { isKnownTimezone } from "@/lib/timezones";
import { offerVisible } from "@/lib/products/offers-rules";
import { kindSpec } from "@/lib/products/kinds";
import {
  MAX_FUTURE_SLOTS,
  MAX_NOTE,
  MIN_REASON,
  bookingAllowed,
  canMarkAttendance,
  cancelBookingAllowed,
  expandSeries,
  slotCancellable,
  slotManagedBy,
  type SeriesReason,
} from "@/lib/classes/rules";
import { generateTicketToken, hashTicketToken, ticketUrl } from "@/lib/classes/ticket";
import { validateLive } from "@/lib/classes/live";
import { AUTO_REVERT_REASONS, markAllowed, type MarkReason } from "@/lib/passes/rules";
import { pickLocale } from "@/lib/locales";
import { notifyInstructorAssigned, notifySlotCancelled } from "@/lib/classes/notify";

/**
 * Расписание занятий (слайс DI, ТЗ WPP 4/7/11).
 *
 * Калитка спрашивается **в самом действии**, а не только на экране: серверное действие
 * вызывается прямым запросом (дыра, которую живой прогон BA нашёл у `startMfaEnrollment`).
 */
type Fail<R extends string> = { ok: false; reason: R | "unauth" | "forbidden" | "not_found" };

async function viewer(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

/** Право вести расписание предприятия: `classes: EDIT` плюс живое предприятие. */
async function scheduleGate(companyId: string) {
  const userId = await viewer();
  if (!userId) return { userId: null, company: null as null | { id: string; name: string }, scope: [] as string[], canEdit: false };
  const { company, permissions, pointScope } = await getViewerCompanyById(companyId);
  if (!company || company.suspendedAt || company.deletedAt) {
    return { userId, company: null, scope: [], canEdit: false };
  }
  return {
    userId,
    company: { id: company.id, name: company.displayName },
    scope: pointScope,
    canEdit: canEditSection(permissions, "classes"),
  };
}

export type CreateSlotsReason =
  | SeriesReason
  | "offer_not_found"
  | "not_a_class"
  | "place_invalid"
  | "instructor_invalid"
  | "too_many_slots"
  | "live_url_invalid";

/**
 * Поставить занятие или серию занятий.
 *
 * Слот принадлежит предложению продавца: расписание — его свойство, а не свойство
 * паспорта (то же деление, что у цены в BC). Пояс берётся у зала (BN) и только у
 * онлайн-слота спрашивается у продавца: без пояса «19:00» — неизвестно чей вечер.
 */
export async function createClassSlots(input: {
  companyId: string;
  productId: string;
  startDay: string;
  time: string;
  durationMin: number;
  /** `null` — без ограничения мест; законно только у онлайн-занятия (слайс DZ). */
  capacity: number | null;
  weekdays: string[];
  weeks: number;
  pointId: string | null;
  online: boolean;
  timezone: string | null;
  instructorUserId: string | null;
  /**
   * Ссылка на трансляцию **этих** занятий (слайс DZ). Пусто — берётся постоянная комната
   * предложения; своя у занятия сильнее. Наружу не отдаётся: её видит только владелец
   * живой записи и только в окне раскрытия.
   */
  liveUrl?: string | null;
  note: string | null;
}): Promise<{ ok: true; created: number } | Fail<CreateSlotsReason>> {
  const g = await scheduleGate(input.companyId);
  if (!g.userId) return { ok: false, reason: "unauth" };
  if (!g.company || !g.canEdit) return { ok: false, reason: "forbidden" };

  const offer = await prisma.productOffer.findUnique({
    where: { companyId_productId: { companyId: g.company.id, productId: input.productId } },
    select: { id: true, unit: true, product: { select: { kind: true, name: true } } },
  });
  if (!offer) return { ok: false, reason: "offer_not_found" };
  // Расписание ведётся у занятия: у товара наличие считает полка, у работы мастера —
  // заказ (DE). Тип решает, чем меряется наличие (правило DG).
  if (kindSpec(offer.product.kind).meter !== "slots") return { ok: false, reason: "not_a_class" };

  // Место: либо свой живой зал, либо онлайн. Чужая точка и снятая надзором не годятся.
  let timezone = input.timezone ?? "";
  let pointId: string | null = null;
  if (input.online) {
    if (!isKnownTimezone(timezone)) return { ok: false, reason: "timezone_invalid" };
  } else {
    if (!input.pointId) return { ok: false, reason: "place_invalid" };
    const point = await prisma.companyPoint.findFirst({
      where: {
        id: input.pointId,
        companyId: g.company.id,
        status: "APPROVED",
        deletedAt: null,
        suspendedAt: null,
      },
      select: { id: true, timezone: true },
    });
    if (!point) return { ok: false, reason: "place_invalid" };
    if (!pointScopeAllows(g.scope, point.id)) return { ok: false, reason: "forbidden" };
    pointId = point.id;
    // Пояс зала — свойство места (BN). Нет его у точки — спрашиваем продавца: иначе
    // «открыто сейчас» и «занятие в 19:00» считались бы в поясе сервера.
    timezone = point.timezone || timezone;
    if (!isKnownTimezone(timezone)) return { ok: false, reason: "timezone_invalid" };
  }

  // Инструктор — член команды (чужого человека в расписание не вписать: его имя наружу
  // идёт только с его же согласия, правило DD).
  if (input.instructorUserId) {
    const member = await prisma.companyMember.findUnique({
      where: { companyId_userId: { companyId: g.company.id, userId: input.instructorUserId } },
      select: { userId: true },
    });
    if (!member) return { ok: false, reason: "instructor_invalid" };
  }

  // Ссылка занятия разбирается тем же модулем, что комната предложения: правило одно
  // (только https, парсером адресов, а не регуляркой — правило CP).
  const live = validateLive({ platform: null, platformCustom: null, url: input.liveUrl ?? null, opensMin: null });
  if (!live.ok) return { ok: false, reason: "live_url_invalid" };

  const planned = expandSeries(
    {
      startDay: input.startDay,
      time: input.time,
      durationMin: input.durationMin,
      capacity: input.capacity,
      online: input.online,
      timezone,
      weekdays: input.weekdays,
      weeks: input.weeks,
    },
    { now: new Date(), knownTimezone: isKnownTimezone },
  );
  if (!planned.ok) return { ok: false, reason: planned.reason };

  // Потолок считается до работы (приём BC): предприятие не должно узнавать о нём из
  // половины записанной серии.
  const future = await prisma.classSlot.count({
    where: { offerId: offer.id, status: "SCHEDULED", startsAt: { gt: new Date() } },
  });
  if (future + planned.slots.length > MAX_FUTURE_SLOTS) return { ok: false, reason: "too_many_slots" };

  const note = (input.note ?? "").trim().slice(0, MAX_NOTE) || null;
  await prisma.classSlot.createMany({
    data: planned.slots.map((s) => ({
      offerId: offer.id,
      companyId: g.company!.id,
      productId: input.productId,
      startsAt: s.startsAt,
      endsAt: s.endsAt,
      timezone,
      capacity: input.capacity,
      pointId,
      online: input.online,
      liveUrl: live.value.url,
      instructorUserId: input.instructorUserId,
      note,
      createdById: g.userId,
    })),
  });

  await logCompanyAction({
    companyId: g.company.id,
    actorUserId: g.userId,
    action: "CLASS_SLOTS_CREATED",
    subject: `${offer.product.name} · ${planned.slots.length}`,
  });

  // Инструктору — одна весть на серию: шестнадцать писем об одном расписании это спам.
  if (input.instructorUserId && input.instructorUserId !== g.userId) {
    await notifyInstructorAssigned({
      userId: input.instructorUserId,
      companyId: g.company.id,
      companyName: g.company.name,
      productName: offer.product.name,
      count: planned.slots.length,
      firstSlot: { ...planned.slots[0], timezone },
    });
  }

  revalidatePath(`/cabinet/companies/${g.company.id}/classes`);
  return { ok: true, created: planned.slots.length };
}

/**
 * Отменить занятие. Слот не удаляется: записавшиеся уже строили планы, и причина им
 * причитается. Все записи переходят в `CANCELLED` с пометкой «отменил продавец».
 */
export async function cancelClassSlot(input: {
  slotId: string;
  reason: string;
}): Promise<{ ok: true; notified: number } | Fail<"reason_required" | "already_cancelled" | "already_started">> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };

  const slot = await prisma.classSlot.findUnique({
    where: { id: input.slotId },
    select: {
      id: true,
      companyId: true,
      status: true,
      startsAt: true,
      endsAt: true,
      timezone: true,
      capacity: true,
      bookedSeats: true,
      pointId: true,
      instructorUserId: true,
      product: { select: { name: true } },
      company: { select: { displayName: true } },
      bookings: { where: { status: "BOOKED" }, select: { id: true, userId: true } },
    },
  });
  if (!slot) return { ok: false, reason: "not_found" };

  const g = await scheduleGate(slot.companyId);
  if (!g.userId) return { ok: false, reason: "unauth" };
  if (!g.company) return { ok: false, reason: "forbidden" };
  if (!slotManagedBy(slot, { userId: g.userId, canEdit: g.canEdit })) return { ok: false, reason: "forbidden" };
  if (!pointScopeAllows(g.scope, slot.pointId)) return { ok: false, reason: "forbidden" };
  if (slot.status === "CANCELLED") return { ok: false, reason: "already_cancelled" };
  // Прошедшее занятие не отменяется: оно либо состоялось, либо нет, и честная запись об
  // этом — отметки прихода (найдено живым прогоном).
  if (!slotCancellable(slot, new Date())) return { ok: false, reason: "already_started" };

  const reason = input.reason.trim();
  if (reason.length < MIN_REASON) return { ok: false, reason: "reason_required" };

  await prisma.$transaction(async (tx) => {
    await tx.classSlot.update({
      where: { id: slot.id },
      data: { status: "CANCELLED", cancelReason: reason, cancelledAt: new Date() },
    });
    await tx.classBooking.updateMany({
      where: { slotId: slot.id, status: "BOOKED" },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancelledBySeller: true },
    });
    // Занятие отменил продавец — значит посещения, списанные с абонементов на него,
    // возвращаются всем (слайс DJ): человек не виноват, что занятие не состоялось.
    const visits = await tx.passVisit.findMany({
      where: { slotId: slot.id, revertedAt: null },
      select: { id: true, passId: true },
    });
    for (const v of visits) {
      const reverted = await tx.passVisit.updateMany({
        where: { id: v.id, revertedAt: null },
        data: { revertedAt: new Date(), revertReason: AUTO_REVERT_REASONS[1] },
      });
      if (reverted.count > 0) {
        await tx.pass.update({ where: { id: v.passId }, data: { usedVisits: { decrement: 1 } } });
      }
    }
  });

  await logCompanyAction({
    companyId: slot.companyId,
    actorUserId: g.userId,
    action: "CLASS_SLOT_CANCELLED",
    subject: `${slot.product.name} · ${reason}`,
  });

  await notifySlotCancelled({
    userIds: slot.bookings.map((b) => b.userId),
    productName: slot.product.name,
    companyName: slot.company.displayName,
    slot: { startsAt: slot.startsAt, endsAt: slot.endsAt, timezone: slot.timezone },
    reason,
  });

  revalidatePath(`/cabinet/companies/${slot.companyId}/classes`);
  return { ok: true, notified: slot.bookings.length };
}

/** Отметить приход. Только после начала занятия: «пришёл» заранее — не факт, а обещание. */
export async function markClassAttendance(input: {
  bookingId: string;
  status: "ATTENDED" | "NO_SHOW";
}): Promise<{ ok: true } | Fail<"too_early" | "cancelled">> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };

  const booking = await prisma.classBooking.findUnique({
    where: { id: input.bookingId },
    select: {
      id: true,
      status: true,
      slot: {
        select: {
          id: true,
          companyId: true,
          status: true,
          startsAt: true,
          capacity: true,
          bookedSeats: true,
          pointId: true,
          instructorUserId: true,
          product: { select: { name: true } },
        },
      },
    },
  });
  if (!booking) return { ok: false, reason: "not_found" };

  const g = await scheduleGate(booking.slot.companyId);
  if (!g.userId) return { ok: false, reason: "unauth" };
  if (!g.company) return { ok: false, reason: "forbidden" };
  if (!slotManagedBy(booking.slot, { userId: g.userId, canEdit: g.canEdit })) return { ok: false, reason: "forbidden" };
  if (!pointScopeAllows(g.scope, booking.slot.pointId)) return { ok: false, reason: "forbidden" };
  if (booking.status === "CANCELLED" || booking.slot.status === "CANCELLED") return { ok: false, reason: "cancelled" };
  if (!canMarkAttendance(booking, booking.slot, new Date())) return { ok: false, reason: "too_early" };

  await prisma.classBooking.update({
    where: { id: booking.id },
    data: { status: input.status, markedAt: new Date(), markedById: g.userId },
  });
  await logCompanyAction({
    companyId: booking.slot.companyId,
    actorUserId: g.userId,
    action: "CLASS_ATTENDANCE_MARKED",
    subject: `${booking.slot.product.name} · ${input.status === "ATTENDED" ? "+" : "−"}`,
  });

  revalidatePath(`/cabinet/companies/${booking.slot.companyId}/classes/${booking.slot.id}`);
  return { ok: true };
}

/**
 * Записаться на занятие.
 *
 * Денег нет: запись занимает место, а оплата идёт у продавца, вне платформы, — и так и
 * сказано на экране (правило CK «продажа — не платёж»). Место занимается `increment`-ом
 * внутри транзакции с проверкой **после** применения: проверка «до» под двумя
 * одновременными записями пропускает обе (приём `applyDeltas` в BC).
 */
export async function bookClassSlot(input: {
  slotId: string;
  /**
   * Записаться **по абонементу** (слайс DJ, ТЗ 11 «оплачивает или списывает с
   * абонемента»). Посещение списывается при записи: место занято, и покрыть его обязан
   * абонемент. Отмена записи возвращает посещение; неявка — нет: место держали.
   */
  passId?: string | null;
}): Promise<
  | { ok: true; ticket: string; passLeft?: number | null }
  | Fail<"slot_cancelled" | "slot_started" | "slot_full" | "already_booked" | "too_many" | MarkReason | "pass_not_found">
> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };

  const slot = await prisma.classSlot.findUnique({
    where: { id: input.slotId },
    select: {
      id: true,
      status: true,
      startsAt: true,
      capacity: true,
      bookedSeats: true,
      companyId: true,
      productId: true,
      offer: {
        select: {
          status: true,
          recallHoldAt: true,
          company: { select: { status: true, suspendedAt: true, deletedAt: true } },
          product: { select: { publishedAt: true, suspendedAt: true, deletedAt: true, mergedIntoId: true, slug: true } },
        },
      },
    },
  });
  if (!slot) return { ok: false, reason: "not_found" };
  // Запись идёт публичным путём, значит и видимость та же, что у цены: снятое надзором
  // предприятие и чёрновой паспорт мест не предлагают.
  if (!offerVisible(slot.offer, slot.offer.company, slot.offer.product)) return { ok: false, reason: "not_found" };

  const [mine, future] = await Promise.all([
    prisma.classBooking.findUnique({
      where: { slotId_userId: { slotId: slot.id, userId } },
      select: { id: true, status: true },
    }),
    prisma.classBooking.count({
      where: { userId, status: "BOOKED", slot: { startsAt: { gt: new Date() }, status: "SCHEDULED" } },
    }),
  ]);
  const allowed = bookingAllowed(slot, {
    now: new Date(),
    // Снятая своя запись повторной записи не мешает: место освободилось, человек передумал.
    alreadyBooked: Boolean(mine && mine.status !== "CANCELLED"),
    futureBookings: future,
  });
  if (!allowed.ok) return { ok: false, reason: allowed.reason };

  // Абонемент сверяется **до** записи, чтобы отказать словами, ничего не записав; решающей
  // проверкой остаётся получившееся число внутри транзакции (приём BC/DI).
  let pass: {
    id: string;
    status: "ISSUED" | "ACTIVE" | "CANCELLED";
    totalVisits: number | null;
    usedVisits: number;
    expiresAt: Date | null;
    activationExpiresAt: Date;
    appliesToProductId: string | null;
  } | null = null;
  if (input.passId) {
    pass = await prisma.pass.findFirst({
      // Абонемент — свой, этого же предприятия: чужое занятие им не оплачивается.
      where: { id: input.passId, holderUserId: userId, companyId: slot.companyId },
      select: {
        id: true,
        status: true,
        totalVisits: true,
        usedVisits: true,
        expiresAt: true,
        activationExpiresAt: true,
        appliesToProductId: true,
      },
    });
    if (!pass) return { ok: false, reason: "pass_not_found" };
    const okPass = markAllowed(pass, {
      now: new Date(),
      // Запись на занятие — не вход в зал: две записи подряд на разные занятия законны,
      // поэтому окно двойного нажатия тут не считается.
      lastVisitAt: null,
      productId: slot.productId,
      appliesToProductId: pass.appliesToProductId,
    });
    if (!okPass.ok) return { ok: false, reason: okPass.reason };
  }

  const token = generateTicketToken();
  let passLeft: number | null | undefined;
  try {
    await prisma.$transaction(async (tx) => {
      const updated = await tx.classSlot.update({
        where: { id: slot.id },
        data: { bookedSeats: { increment: 1 } },
        select: { bookedSeats: true, capacity: true, status: true },
      });
      // Проверка после применения: `UPDATE … increment` строку блокирует, поэтому два
      // одновременных нажатия на последнее место не пройдут оба.
      // Безлимитное занятие переполнить нельзя: проверять нечего (слайс DZ).
      if ((updated.capacity !== null && updated.bookedSeats > updated.capacity) || updated.status !== "SCHEDULED") {
        throw new Error("slot_full");
      }
      let bookingId: string;
      if (mine) {
        const row = await tx.classBooking.update({
          where: { id: mine.id },
          data: {
            status: "BOOKED",
            ticketHash: hashTicketToken(token),
            cancelledAt: null,
            cancelledBySeller: false,
            markedAt: null,
            markedById: null,
          },
          select: { id: true },
        });
        bookingId = row.id;
      } else {
        const row = await tx.classBooking.create({
          data: { slotId: slot.id, userId, ticketHash: hashTicketToken(token) },
          select: { id: true },
        });
        bookingId = row.id;
      }

      if (pass) {
        const after = await tx.pass.update({
          where: { id: pass.id },
          data: { usedVisits: { increment: 1 } },
          select: { usedVisits: true, totalVisits: true, status: true, expiresAt: true },
        });
        // Та же проверка после применения, что у кассы и у склада: `UPDATE … increment`
        // строку блокирует, поэтому две одновременные записи последним посещением не
        // пройдут обе.
        const now2 = new Date();
        if (
          after.status !== "ACTIVE" ||
          (after.totalVisits !== null && after.usedVisits > after.totalVisits) ||
          (after.expiresAt && after.expiresAt.getTime() <= now2.getTime())
        ) {
          throw new Error("used_up");
        }
        await tx.passVisit.create({
          data: { passId: pass.id, slotId: slot.id, bookingId, at: now2, markedById: userId },
        });
        passLeft = after.totalVisits === null ? null : Math.max(0, after.totalVisits - after.usedVisits);
      }
    });
  } catch (e) {
    if (e instanceof Error && e.message === "slot_full") return { ok: false, reason: "slot_full" };
    if (e instanceof Error && e.message === "used_up") return { ok: false, reason: "used_up" };
    throw e;
  }

  revalidatePath(`/product/${slot.offer.product.slug}`);
  revalidatePath("/cabinet/classes");
  if (pass) revalidatePath("/cabinet/passes");
  return { ok: true, ticket: token, passLeft };
}

/** Снять свою запись — до начала занятия. Освободившееся место возвращается в слот. */
export async function cancelClassBooking(input: {
  bookingId: string;
}): Promise<{ ok: true } | Fail<"too_late">> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };

  const booking = await prisma.classBooking.findUnique({
    where: { id: input.bookingId },
    select: {
      id: true,
      userId: true,
      status: true,
      slot: { select: { id: true, status: true, startsAt: true, capacity: true, bookedSeats: true } },
    },
  });
  if (!booking || booking.userId !== userId) return { ok: false, reason: "not_found" };
  if (!cancelBookingAllowed(booking, booking.slot, new Date())) return { ok: false, reason: "too_late" };

  await prisma.$transaction(async (tx) => {
    await tx.classBooking.update({
      where: { id: booking.id },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancelledBySeller: false },
    });
    // Счётчик не уходит в минус: отрицательных занятых мест не бывает, а расхождение
    // здесь означало бы дефект, а не состояние (правило сверки остатков BC).
    await tx.classSlot.update({
      where: { id: booking.slot.id },
      data: { bookedSeats: { decrement: booking.slot.bookedSeats > 0 ? 1 : 0 } },
    });
    // Посещение, которым была покрыта запись, возвращается в абонемент (слайс DJ):
    // человек передумал до начала, место освободилось. Неявка посещение **не**
    // возвращает — место держали. Пометка, а не удаление строки: журналы неизменяемы.
    const visit = await tx.passVisit.findFirst({
      where: { bookingId: booking.id, revertedAt: null },
      select: { id: true, passId: true },
    });
    if (visit) {
      const reverted = await tx.passVisit.updateMany({
        where: { id: visit.id, revertedAt: null },
        data: { revertedAt: new Date(), revertReason: AUTO_REVERT_REASONS[0] },
      });
      if (reverted.count > 0) {
        await tx.pass.update({ where: { id: visit.passId }, data: { usedVisits: { decrement: 1 } } });
      }
    }
  });

  revalidatePath("/cabinet/classes");
  revalidatePath("/cabinet/passes");
  return { ok: true };
}

/**
 * Показать билет снова.
 *
 * В базе лежит только sha256 ссылки, поэтому прежний адрес восстановить нечем — и это
 * так задумано (дамп таблицы не должен давать чужие билеты). Нажатие выдаёт **новую**
 * ссылку и гасит прежнюю: билет — предъявитель, и держать открытым список предъявителей
 * нельзя. Тот же приём, которым CK показывает копию чека.
 */
export async function issueTicketLink(input: {
  bookingId: string;
  locale: string;
}): Promise<{ ok: true; url: string } | Fail<"cancelled">> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };
  const booking = await prisma.classBooking.findUnique({
    where: { id: input.bookingId },
    select: { id: true, userId: true, status: true, slot: { select: { status: true } } },
  });
  if (!booking || booking.userId !== userId) return { ok: false, reason: "not_found" };
  if (booking.status === "CANCELLED" || booking.slot.status === "CANCELLED") {
    return { ok: false, reason: "cancelled" };
  }
  const token = generateTicketToken();
  await prisma.classBooking.update({
    where: { id: booking.id },
    data: { ticketHash: hashTicketToken(token) },
  });
  return { ok: true, url: ticketUrl(pickLocale(input.locale), token) };
}
