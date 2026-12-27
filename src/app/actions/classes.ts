"use server";

import { parseRoom, roomClash } from "@/lib/classes/room";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getViewerCompanyById, canEditSection } from "@/lib/business";
import { pointScopeAllows } from "@/lib/company-team/permissions";
import { logCompanyAction } from "@/lib/company-team/journal";
import { isKnownTimezone } from "@/lib/timezones";
import { offerVisible } from "@/lib/products/offers-rules";
import { isSchedulable, sessionKind } from "@/lib/products/kinds";
import { parseSpanMax, spanChain } from "@/lib/classes/span";
import { unmergeSlot } from "@/lib/classes/span-write";
import { MAX_SESSION, overlapsAny, splitIntoSessions, validSession } from "@/lib/classes/time-blocks";
import {
  MAX_FUTURE_SLOTS,
  MAX_NOTE,
  MIN_REASON,
  bookingAllowed,
  canMarkAttendance,
  cancelBookingAllowed,
  expandSeries,
  isLateCancel,
  slotCancellable,
  slotManagedBy,
  sessionPrice,
  sessionUnits,
  type SeriesReason,
} from "@/lib/classes/rules";
import { MAX_RANGE_CANCEL, rangeContains, rangeWindow, slotLocalDay, validateRange, type RangeReason } from "@/lib/classes/range";
import { offerAcceptable, waitlistAllowed, type WaitlistReason } from "@/lib/classes/waitlist";
import { handoffSeat } from "@/lib/classes/handoff";
import { rescheduleAllowed, rescheduleTargetAllowed, type RescheduleReason } from "@/lib/products/warranty";
import { generateTicketToken, hashTicketToken, ticketUrl } from "@/lib/classes/ticket";
import { nameShareable, validateStudentNote, type StudentNoteReason } from "@/lib/classes/roster";
import { parsePraiseNote, praiseAllowed, type PraiseReason } from "@/lib/classes/praise";
import { validateLive } from "@/lib/classes/live";
import { cashAcceptAllowed, isClassPayMethod, payMethodsFor, type ClassPayMethodValue } from "@/lib/classes/payment";
import { AUTO_REVERT_REASONS, markAllowed, type MarkReason } from "@/lib/passes/rules";
import { pickLocale } from "@/lib/locales";
import {
  notifyInstructorAssigned,
  notifySlotCancelled,
  notifySlotsCancelledBatch,
  notifyWaitlistCancelled,
  notifyWaitlistOffer,
} from "@/lib/classes/notify";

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
  | "live_url_invalid"
  | "session_invalid"
  | "slot_overlap"
  | "instructor_busy"
  | "room_invalid"
  | "room_busy";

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
  /**
   * Сеанс услуги и аренды, минут (слайс JF). Тогда `time` + `durationMin` — **окно
   * приёма**, и сервер режет его на сеансы по одному месту. У занятия не принимается.
   */
  sessionMin?: number | null;
  /** Зал или кабинет внутри точки (слайс JK): слово продавца, общий ресурс всех предложений точки. */
  room?: string | null;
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
  if (!isSchedulable(offer.product.kind)) return { ok: false, reason: "not_a_class" };
  // Услуга и аренда (JF): один человек на сеанс — одно место, один ресурс. Ёмкость не
  // спрашиваем вовсе: «12 мест на массаж» — бессмыслица, и браузеру её веры нет.
  const sessions = sessionKind(offer.product.kind);
  let sessionMin: number | null = null;
  if (sessions) {
    sessionMin = input.sessionMin == null ? input.durationMin : validSession(input.sessionMin);
    if (sessionMin === null) return { ok: false, reason: "session_invalid" };
  }
  const capacity = sessions ? 1 : input.capacity;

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

  // Комната — только у зала: у онлайн-занятия комнаты не бывает.
  const roomParsed = parseRoom(input.online ? null : input.room);
  if (!roomParsed.ok) return { ok: false, reason: "room_invalid" };
  const room = roomParsed.value;

  // Ссылка занятия разбирается тем же модулем, что комната предложения: правило одно
  // (только https, парсером адресов, а не регуляркой — правило CP).
  const live = validateLive({ platform: null, platformCustom: null, url: input.liveUrl ?? null, opensMin: null });
  if (!live.ok) return { ok: false, reason: "live_url_invalid" };

  const planned = expandSeries(
    {
      startDay: input.startDay,
      time: input.time,
      durationMin: input.durationMin,
      capacity,
      online: input.online,
      timezone,
      weekdays: input.weekdays,
      weeks: input.weeks,
    },
    // Окно приёма бывает и «9:00–20:00» — шире потолка одного занятия.
    { now: new Date(), knownTimezone: isKnownTimezone, maxMinutes: sessions ? MAX_SESSION : undefined },
  );
  if (!planned.ok) return { ok: false, reason: planned.reason };
  const slots = sessionMin && sessions ? splitIntoSessions(planned.slots, sessionMin) : planned.slots;
  if (slots.length === 0) return { ok: false, reason: "session_invalid" };
  if (sessions) {
    // У ресурса одно место: сеанс, пересекающий уже стоящий, — двойная бронь.
    const existing = await prisma.classSlot.findMany({
      where: {
        offerId: offer.id,
        status: "SCHEDULED",
        startsAt: { lt: slots[slots.length - 1].endsAt },
        endsAt: { gt: slots[0].startsAt },
      },
      select: { startsAt: true, endsAt: true },
    });
    if (overlapsAny(slots, existing)) return { ok: false, reason: "slot_overlap" };
  }
  // Ведущий — общий ресурс всех предложений (после JF): один человек не ведёт два занятия
  // и не принимает двух клиентов в одно время, в какой бы студии они ни стояли. Это факт,
  // а не догадка. «Зал» общим ресурсом не считаем: точка — это адрес студии целиком, а не
  // комната, и проверка по ней отвергала бы законное (два кабинета в одном доме).
  if (input.instructorUserId) {
    const busy = await prisma.classSlot.findMany({
      where: {
        instructorUserId: input.instructorUserId,
        status: "SCHEDULED",
        startsAt: { lt: slots[slots.length - 1].endsAt },
        endsAt: { gt: slots[0].startsAt },
      },
      select: { startsAt: true, endsAt: true },
    });
    if (overlapsAny(slots, busy)) return { ok: false, reason: "instructor_busy" };
  }
  // Названная комната точки — общий ресурс всех предложений предприятия (слайс JK): два
  // занятия в «Большом зале» в одно время — двойная бронь. Сравнение без учёта регистра.
  if (room && pointId) {
    const inPoint = await prisma.classSlot.findMany({
      where: {
        pointId,
        room: { not: null },
        status: "SCHEDULED",
        startsAt: { lt: slots[slots.length - 1].endsAt },
        endsAt: { gt: slots[0].startsAt },
      },
      select: { startsAt: true, endsAt: true, room: true },
    });
    if (roomClash(slots, room, inPoint)) return { ok: false, reason: "room_busy" };
  }

  // Потолок считается до работы (приём BC): предприятие не должно узнавать о нём из
  // половины записанной серии.
  const future = await prisma.classSlot.count({
    where: { offerId: offer.id, status: "SCHEDULED", startsAt: { gt: new Date() } },
  });
  if (future + slots.length > MAX_FUTURE_SLOTS) return { ok: false, reason: "too_many_slots" };

  const note = (input.note ?? "").trim().slice(0, MAX_NOTE) || null;
  await prisma.classSlot.createMany({
    data: slots.map((s) => ({
      offerId: offer.id,
      companyId: g.company!.id,
      productId: input.productId,
      startsAt: s.startsAt,
      endsAt: s.endsAt,
      timezone,
      capacity,
      pointId,
      room,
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
    subject: `${offer.product.name} · ${slots.length}`,
  });

  // Инструктору — одна весть на серию: шестнадцать писем об одном расписании это спам.
  if (input.instructorUserId && input.instructorUserId !== g.userId) {
    await notifyInstructorAssigned({
      userId: input.instructorUserId,
      companyId: g.company.id,
      companyName: g.company.name,
      productName: offer.product.name,
      count: slots.length,
      firstSlot: { ...slots[0], timezone },
    });
  }

  revalidatePath(`/cabinet/companies/${g.company.id}/classes`);
  return { ok: true, created: slots.length };
}

/**
 * Отменить занятие. Слот не удаляется: записавшиеся уже строили планы, и причина им
 * причитается. Все записи переходят в `CANCELLED` с пометкой «отменил продавец».
 */
/**
 * Предел «сеансов подряд одной записью» (слайс JM). Это настройка расписания услуги, а не
 * цены: ставит тот, кто ведёт расписание (`classes: EDIT`). Пусто — выбора длины нет.
 */
export async function setSessionSpan(input: {
  companyId: string;
  productId: string;
  max: string | number | null;
}): Promise<{ ok: true; max: number | null } | Fail<"offer_not_found" | "not_a_session" | "span_invalid">> {
  const g = await scheduleGate(input.companyId);
  if (!g.userId) return { ok: false, reason: "unauth" };
  if (!g.company || !g.canEdit) return { ok: false, reason: "forbidden" };
  const parsed = parseSpanMax(input.max);
  if (!parsed.ok) return { ok: false, reason: "span_invalid" };
  const offer = await prisma.productOffer.findUnique({
    where: { companyId_productId: { companyId: g.company.id, productId: input.productId } },
    select: { id: true, sessionMaxSpan: true, product: { select: { kind: true, slug: true } } },
  });
  if (!offer) return { ok: false, reason: "offer_not_found" };
  if (!sessionKind(offer.product.kind)) return { ok: false, reason: "not_a_session" };
  if (offer.sessionMaxSpan !== parsed.value) {
    await prisma.productOffer.update({ where: { id: offer.id }, data: { sessionMaxSpan: parsed.value } });
    await logCompanyAction({
      companyId: g.company.id,
      actorUserId: g.userId,
      action: "SESSION_SPAN_SET",
      subject: offer.product.slug,
      meta: { max: parsed.value },
    });
  }
  revalidatePath(`/product/${offer.product.slug}`);
  return { ok: true, max: parsed.value };
}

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
      /// Ждущие места (слайс EA): им причитается своя весть — записи у них не было.
      waitlist: { where: { status: { in: ["WAITING", "OFFERED"] } }, select: { id: true, userId: true } },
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
    // Очередь гаснет вместе с занятием (слайс EA): обещанное место относилось именно к
    // нему, и держать его дальше нечему.
    await tx.classWaitlist.updateMany({
      where: { slotId: slot.id, status: { in: ["WAITING", "OFFERED"] } },
      data: { status: "EXPIRED", holdUntil: null },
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
  await notifyWaitlistCancelled({
    userIds: slot.waitlist.map((w) => w.userId),
    productName: slot.product.name,
    companyName: slot.company.displayName,
    slot: { startsAt: slot.startsAt, endsAt: slot.endsAt, timezone: slot.timezone },
    reason,
  });

  // Снятое занятие гасит обещания рекомендателям (слайс GI): покупки не стало.
  try {
    const { cancelReferralsForSlots } = await import("@/lib/referrals/attach");
    await cancelReferralsForSlots([slot.id], "purchase_cancelled");
  } catch (e) {
    console.error("referral_cancel_on_slot_failed", slot.id, e);
  }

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
  /**
   * Согласие показать преподавателю **имя** вместо `@имени входа` (слайс FL). Opt-in:
   * умолчание — нет. Отзывается всегда, своим переключателем у записи в кабинете.
   */
  shareName?: boolean;
  /**
   * Как человек собирается платить (слайс FZ): наличными на входе или онлайн. Способ —
   * его слово, а не наш вывод; факт платежа подтвердит тот, кто его наблюдал. Пусто —
   * способ не назван, и денег никто не ждёт (старые записи и бесплатные занятия).
   */
  payMethod?: string | null;
  /**
   * Сколько сеансов подряд взять одной записью (слайс JM). Только у услуги и аренды и
   * только в пределе продавца: соседи склеиваются в одну запись с одним билетом.
   */
  span?: number | null;
}): Promise<
  | { ok: true; ticket: string; passLeft?: number | null; bookingId: string; payMethod: ClassPayMethodValue | null }
  | Fail<
      | "slot_cancelled"
      | "slot_started"
      | "slot_full"
      | "already_booked"
      | "too_many"
      | MarkReason
      | "pass_not_found"
      | "pay_method_unavailable"
      | "span_unavailable"
    >
> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };

  const slot = await prisma.classSlot.findUnique({
    where: { id: input.slotId },
    select: {
      id: true,
      status: true,
      startsAt: true,
      endsAt: true,
      capacity: true,
      bookedSeats: true,
      companyId: true,
      productId: true,
      offerId: true,
      timezone: true,
      pointId: true,
      room: true,
      instructorUserId: true,
      online: true,
      spanCount: true,
      mergedIntoId: true,
      offer: {
        select: {
          sessionMaxSpan: true,
          unit: true,
          status: true,
          recallHoldAt: true,
          accessRevokedAt: true,
          exportHoldAt: true,
          licenseHoldAt: true,
          // Цена и режим — для снимка оплаты (слайс FZ): человек платит ту цену, что ему
          // назвали при записи, а не ту, что продавец поставит завтра.
          price: true,
          currency: true,
          priceMode: true,
          payAtEntry: true,
          company: {
            select: {
              status: true,
              suspendedAt: true,
              deletedAt: true,
              payLink: { select: { linkId: true, unit: true, coinSymbol: true, hiddenAt: true } },
            },
          },
          product: { select: { publishedAt: true, suspendedAt: true, deletedAt: true, mergedIntoId: true, slug: true, kind: true } },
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

  // Длина записи (слайс JM). Цепочка соседей сверяется до записи, чтобы отказать словами;
  // решающей проверкой остаётся условное поглощение внутри транзакции.
  const want = input.span == null ? 1 : Math.floor(Number(input.span));
  let chain: { id: string; endsAt: Date }[] = [];
  if (want !== 1) {
    const max = slot.offer.sessionMaxSpan ?? 0;
    if (!sessionKind(slot.offer.product.kind) || !Number.isFinite(want) || want < 2 || want > max || pass) {
      return { ok: false, reason: "span_unavailable" };
    }
    const pool = await prisma.classSlot.findMany({
      where: { offerId: slot.offerId, status: "SCHEDULED", mergedIntoId: null, startsAt: { gte: slot.endsAt } },
      orderBy: [{ startsAt: "asc" }],
      take: want * 4,
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        timezone: true,
        pointId: true,
        room: true,
        instructorUserId: true,
        online: true,
        capacity: true,
        bookedSeats: true,
        status: true,
        spanCount: true,
        mergedIntoId: true,
      },
    });
    const found = spanChain(slot, pool, want);
    if (!found) return { ok: false, reason: "span_unavailable" };
    chain = found;
  }
  const spanEnd = chain.length > 0 ? chain[chain.length - 1].endsAt : slot.endsAt;

  // Способ оплаты (слайс FZ). Абонемент называет себя сам: записался по нему — значит
  // место покрыто посещением, и просить второй ответ незачем (правило BI).
  const priced =
    slot.offer.priceMode === "NEGOTIABLE" || slot.offer.priceMode === "ON_REQUEST"
      ? null
      : {
          amount: sessionPrice(Number(slot.offer.price), sessionUnits(slot.offer.unit, slot.startsAt, spanEnd, want === 1 ? slot.spanCount : want)),
          currency: slot.offer.currency,
        };
  const offered = payMethodsFor({
    price: priced,
    payLink: slot.offer.company.payLink,
    hasPass: Boolean(pass),
    cashAllowed: slot.offer.payAtEntry,
  });
  let payMethod: ClassPayMethodValue | null = null;
  if (pass) {
    payMethod = "PASS";
  } else if (input.payMethod) {
    const raw = input.payMethod;
    if (!isClassPayMethod(raw) || raw === "PASS") return { ok: false, reason: "pay_method_unavailable" };
    // Способ, которого предприятие не предлагает, не принимаем вслух: онлайн без живой
    // ссылки приёма платежей вёл бы человека на страницу, которой нет (правило BI).
    if ((raw === "CASH" && !offered.cash) || (raw === "ONLINE" && !offered.online)) {
      return { ok: false, reason: "pay_method_unavailable" };
    }
    payMethod = raw;
  }
  // Снимок цены — только у денежных способов: у абонемента денег не было вовсе.
  const payAmount = payMethod === "CASH" || payMethod === "ONLINE" ? priced : null;

  const token = generateTicketToken();
  let passLeft: number | null | undefined;
  let bookingIdOut = "";
  try {
    await prisma.$transaction(async (tx) => {
      // Склейка (слайс JM): соседи поглощаются условно — только если всё ещё свободны.
      // Кто-то успел записаться на соседа — поглощено меньше, чем нужно, и запись не идёт.
      if (chain.length > 0) {
        const absorbed = await tx.classSlot.updateMany({
          where: {
            id: { in: chain.map((c) => c.id) },
            status: "SCHEDULED",
            bookedSeats: 0,
            mergedIntoId: null,
            spanCount: 1,
          },
          data: { status: "CANCELLED", mergedIntoId: slot.id, cancelledAt: new Date() },
        });
        if (absorbed.count !== chain.length) throw new Error("span_unavailable");
      }
      const updated = await tx.classSlot.update({
        where: { id: slot.id },
        data: {
          bookedSeats: { increment: 1 },
          ...(chain.length > 0 ? { endsAt: spanEnd, baseEndsAt: slot.endsAt, spanCount: want } : {}),
        },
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
            // Согласие на имя — ответ этой записи: повторная запись после отмены
            // спрашивает его заново, а не наследует прошлый выбор молча.
            nameSharedAt: input.shareName ? new Date() : null,
            // Оплата прежней, снятой записи к новой не относится: место занято заново,
            // и способ человек называет заново (слайс FZ).
            payMethod,
            payAmount: payAmount ? new Prisma.Decimal(payAmount.amount.toFixed(2)) : null,
            payCurrency: payAmount?.currency ?? null,
            paidAt: null,
            paidById: null,
            saleId: null,
          },
          select: { id: true },
        });
        bookingId = row.id;
      } else {
        const row = await tx.classBooking.create({
          data: {
            slotId: slot.id,
            userId,
            ticketHash: hashTicketToken(token),
            nameSharedAt: input.shareName ? new Date() : null,
            payMethod,
            payAmount: payAmount ? new Prisma.Decimal(payAmount.amount.toFixed(2)) : null,
            payCurrency: payAmount?.currency ?? null,
          },
          select: { id: true },
        });
        bookingId = row.id;
      }

      // Своя строка очереди закрывается записью (слайс EA): место получено, ждать нечего.
      // Если это принятое приглашение — она уже `CONVERTED`, и условие по статусу её не
      // тронет второй раз.
      await tx.classWaitlist.updateMany({
        where: { slotId: slot.id, userId, status: { in: ["WAITING", "OFFERED"] } },
        data: { status: "CONVERTED", holdUntil: null },
      });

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
      bookingIdOut = bookingId;
    });
  } catch (e) {
    if (e instanceof Error && e.message === "slot_full") return { ok: false, reason: "slot_full" };
    if (e instanceof Error && e.message === "span_unavailable") return { ok: false, reason: "span_unavailable" };
    if (e instanceof Error && e.message === "used_up") return { ok: false, reason: "used_up" };
    throw e;
  }

  // Рекомендация, приведшая человека на занятие (слайс GI). Сумма — снимок цены записи:
  // у бесплатного занятия и у записи по абонементу её нет вовсе, и тогда обещание
  // считается процентом, а не числом (правило BD).
  try {
    const { attachReferralPurchase } = await import("@/lib/referrals/attach");
    await attachReferralPurchase({
      buyerUserId: userId,
      companyId: slot.companyId,
      kind: "CLASS",
      purchaseId: bookingIdOut,
      items: [
        {
          productId: slot.productId,
          amount: payAmount ? payAmount.amount : null,
          currency: payAmount ? payAmount.currency : null,
        },
      ],
    });
  } catch (e) {
    console.error("referral_attach_on_booking_failed", bookingIdOut, e);
  }

  revalidatePath(`/product/${slot.offer.product.slug}`);
  revalidatePath("/cabinet/classes");
  if (pass) revalidatePath("/cabinet/passes");
  return { ok: true, ticket: token, passLeft, bookingId: bookingIdOut, payMethod };
}

/** Снять свою запись — до начала занятия. Освободившееся место возвращается в слот. */
export async function cancelClassBooking(input: {
  bookingId: string;
}): Promise<{ ok: true; late: boolean } | Fail<"too_late">> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };

  const booking = await prisma.classBooking.findUnique({
    where: { id: input.bookingId },
    select: {
      id: true,
      userId: true,
      status: true,
      slot: {
        select: {
          id: true,
          status: true,
          startsAt: true,
          endsAt: true,
          timezone: true,
          capacity: true,
          bookedSeats: true,
          product: { select: { name: true } },
          company: { select: { displayName: true } },
          offer: { select: { cancelCutoffHours: true } },
        },
      },
    },
  });
  if (!booking || booking.userId !== userId) return { ok: false, reason: "not_found" };
  const now = new Date();
  if (!cancelBookingAllowed(booking, booking.slot, now)) return { ok: false, reason: "too_late" };

  // Поздняя отмена не запрещается, а помечается снимком (слайс EA): отменить можно всегда
  // до начала — освободившееся место лучше мёртвого (решение DI), — а продавец по этой
  // пометке применяет своё правило, вне платформы.
  const late = isLateCancel(booking.slot, booking.slot.offer.cancelCutoffHours, now);
  let handoff: { userId: string; holdUntil: Date } | null = null;

  await prisma.$transaction(async (tx) => {
    await tx.classBooking.update({
      where: { id: booking.id },
      data: { status: "CANCELLED", cancelledAt: now, cancelledBySeller: false, lateCancel: late },
    });
    // Место идёт первому в очереди, и тогда счётчик **не уменьшается**: оно перешло из
    // записи в удержание, то есть занято по-прежнему (слайс EA). Передать некому —
    // освобождаем обычным путём; счётчик не уходит в минус (правило сверки BC).
    // Склеенная запись (слайс JM) расклеивается до передачи места: ждущему в очереди
    // достаётся обычный сеанс, а соседи возвращаются в расписание свободными.
    await unmergeSlot(tx, booking.slot.id);
    const seat = await handoffSeat(tx, booking.slot, now);
    if (seat.kind === "offered") {
      handoff = { userId: seat.userId, holdUntil: seat.holdUntil };
    } else {
      await tx.classSlot.update({
        where: { id: booking.slot.id },
        data: { bookedSeats: { decrement: booking.slot.bookedSeats > 0 ? 1 : 0 } },
      });
    }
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

  if (handoff) {
    const seat: { userId: string; holdUntil: Date } = handoff;
    await notifyWaitlistOffer({
      userId: seat.userId,
      productName: booking.slot.product.name,
      companyName: booking.slot.company.displayName,
      slot: booking.slot,
      holdUntil: seat.holdUntil,
    });
  }

  // Отменённая запись гасит обещание рекомендателю (слайс GI).
  try {
    const { cancelReferralPurchase } = await import("@/lib/referrals/attach");
    await cancelReferralPurchase({ kind: "CLASS", purchaseId: booking.id, reason: "purchase_cancelled" });
  } catch (e) {
    console.error("referral_cancel_on_booking_failed", booking.id, e);
  }

  revalidatePath("/cabinet/classes");
  revalidatePath("/cabinet/passes");
  return { ok: true, late };
}

/**
 * Перенести свою запись на другое занятие того же предложения (ТЗ WPP 12.6, слайс EJ).
 *
 * Перенос — это отмена без потери места: запись, билет и списанное посещение абонемента
 * остаются теми же, меняется только занятие. Отсюда правила (`rescheduleAllowed`):
 * переносить можно **только пока отмена своевременна** — это и есть «удержание при
 * поздней отмене», выраженное без денег; и **один раз на запись**, иначе место гуляет по
 * расписанию и продавец не может планировать зал.
 *
 * Билет **не перевыпускается**: это та же запись, и снимок экрана, сделанный до подвала
 * без сети, обязан работать (правило DJ о постоянном адресе карточки абонемента).
 */
export async function rescheduleClassBooking(input: {
  bookingId: string;
  toSlotId: string;
}): Promise<{ ok: true } | Fail<RescheduleReason | "already_booked">> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };

  const booking = await prisma.classBooking.findUnique({
    where: { id: input.bookingId },
    select: {
      id: true,
      userId: true,
      status: true,
      movedFromSlotId: true,
      slot: {
        select: {
          id: true,
          status: true,
          startsAt: true,
          endsAt: true,
          timezone: true,
          capacity: true,
          bookedSeats: true,
          offerId: true,
          spanCount: true,
          product: { select: { name: true } },
          company: { select: { displayName: true } },
          offer: { select: { cancelCutoffHours: true } },
        },
      },
    },
  });
  if (!booking || booking.userId !== userId) return { ok: false, reason: "not_found" };

  const now = new Date();
  const late = isLateCancel(booking.slot, booking.slot.offer.cancelCutoffHours, now);
  const may = rescheduleAllowed(booking, { id: booking.slot.id, startsAt: booking.slot.startsAt, offerId: booking.slot.offerId, spanCount: booking.slot.spanCount }, { now, late });
  if (!may.ok) return { ok: false, reason: may.reason };

  const target = await prisma.classSlot.findUnique({
    where: { id: input.toSlotId },
    select: {
      id: true,
      offerId: true,
      status: true,
      startsAt: true,
      endsAt: true,
      timezone: true,
      capacity: true,
      bookedSeats: true,
      product: { select: { name: true, slug: true } },
    },
  });
  if (!target) return { ok: false, reason: "not_found" };
  const okTarget = rescheduleTargetAllowed(
    { id: booking.slot.id, offerId: booking.slot.offerId },
    target,
    now,
  );
  if (!okTarget.ok) return { ok: false, reason: okTarget.reason };

  // У записи ключ «занятие × человек»: своя же отменённая запись на целевом занятии
  // переносу не мешает, а живая мешает — иначе на одном занятии вышло бы две записи
  // одного человека.
  const mineThere = await prisma.classBooking.findUnique({
    where: { slotId_userId: { slotId: target.id, userId } },
    select: { id: true, status: true },
  });
  if (mineThere && mineThere.status !== "CANCELLED") return { ok: false, reason: "already_booked" };

  let handoff: { userId: string; holdUntil: Date } | null = null;
  try {
    await prisma.$transaction(async (tx) => {
      // Место на целевом занятии занимается тем же приёмом, что при записи: проверка
      // **после** `increment`, потому что проверка «до» под двумя одновременными
      // переносами пропустила бы оба (правило BC/DI).
      const updated = await tx.classSlot.update({
        where: { id: target.id },
        data: { bookedSeats: { increment: 1 } },
        select: { bookedSeats: true, capacity: true, status: true },
      });
      if ((updated.capacity !== null && updated.bookedSeats > updated.capacity) || updated.status !== "SCHEDULED") {
        throw new Error("target_full");
      }
      // Своя отменённая запись на целевом занятии мешает ключу `slotId+userId`: её
      // удаляем, а перенос несёт свою историю в `movedFromSlotId`.
      if (mineThere) await tx.classBooking.delete({ where: { id: mineThere.id } });
      await tx.classBooking.update({
        where: { id: booking.id },
        data: {
          slotId: target.id,
          movedFromSlotId: booking.slot.id,
          movedAt: now,
          // Напоминание о новом занятии должно прийти заново: штамп стоит на записи
          // (слайс DZ), и оставить его значило бы промолчать о перенесённом занятии.
          remindedAt: null,
        },
      });
      // Посещение абонемента не возвращается и не списывается повторно — занятие будет;
      // но ссылка на занятие в истории абонемента обязана указывать на новое (слайс DJ).
      await tx.passVisit.updateMany({
        where: { bookingId: booking.id, revertedAt: null },
        data: { slotId: target.id },
      });
      // Освободившееся место старого занятия идёт первому в листе ожидания — тем же
      // кодом, что отмена: вторая копия передачи разошлась бы с первой (слайс EA).
      const seat = await handoffSeat(tx, booking.slot, now);
      if (seat.kind === "offered") {
        handoff = { userId: seat.userId, holdUntil: seat.holdUntil };
      } else {
        await tx.classSlot.update({
          where: { id: booking.slot.id },
          data: { bookedSeats: { decrement: booking.slot.bookedSeats > 0 ? 1 : 0 } },
        });
      }
    });
  } catch (e) {
    if (e instanceof Error && e.message === "target_full") return { ok: false, reason: "target_full" };
    throw e;
  }

  if (handoff) {
    const seat: { userId: string; holdUntil: Date } = handoff;
    await notifyWaitlistOffer({
      userId: seat.userId,
      productName: booking.slot.product.name,
      companyName: booking.slot.company.displayName,
      slot: booking.slot,
      holdUntil: seat.holdUntil,
    });
  }

  revalidatePath("/cabinet/classes");
  revalidatePath(`/product/${target.product.slug}`);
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

/**
 * Исключения серии — снятие занятий **за период** (слайс EA, ТЗ «Расписание: слоты,
 * повторы, исключения»).
 *
 * Диапазон — слепое действие: человек не видит, что попадёт, поэтому форма сперва
 * спрашивает числа (`previewClassSlotRange`), и только потом даёт кнопку. Решающий счёт
 * идёт здесь: между предпросмотром и нажатием слот мог появиться.
 */
export type RangeCancelReason = RangeReason | "offer_not_found" | "reason_required" | "range_empty" | "too_many";

/** Что попадёт в период: занятий, записей и ждущих. Чтение, ничего не меняет. */
export async function previewClassSlotRange(input: {
  companyId: string;
  productId: string;
  from: string;
  to: string;
}): Promise<
  | { ok: true; slots: number; bookings: number; waiting: number; days: number }
  | Fail<RangeReason | "offer_not_found">
> {
  const g = await scheduleGate(input.companyId);
  if (!g.userId) return { ok: false, reason: "unauth" };
  if (!g.company || !g.canEdit) return { ok: false, reason: "forbidden" };
  const range = validateRange(input.from, input.to);
  if (!range.ok) return { ok: false, reason: range.reason };

  const picked = await pickSlotsInRange(g, input.productId, range.value.from, range.value.to);
  if (!picked.ok) return { ok: false, reason: picked.reason };
  return {
    ok: true,
    slots: picked.slots.length,
    bookings: picked.slots.reduce((n, s) => n + s.bookings.length, 0),
    waiting: picked.slots.reduce((n, s) => n + s.waitlist.length, 0),
    days: range.value.days,
  };
}

/**
 * Отбор занятий периода. **День считается в поясе самого занятия** (разбор BN, дословно
 * повторён в DI): у слотов одного предложения пояса бывают разные, поэтому запрос сужает
 * широким окном, а точный день решает чистая `slotLocalDay` в коде.
 */
async function pickSlotsInRange(
  g: Awaited<ReturnType<typeof scheduleGate>>,
  productId: string,
  from: string,
  to: string,
) {
  const offer = await prisma.productOffer.findUnique({
    where: { companyId_productId: { companyId: g.company!.id, productId } },
    select: { id: true, product: { select: { name: true } }, company: { select: { displayName: true } } },
  });
  if (!offer) return { ok: false as const, reason: "offer_not_found" as const };

  const window = rangeWindow(from, to);
  const rows = await prisma.classSlot.findMany({
    where: {
      offerId: offer.id,
      status: "SCHEDULED",
      startsAt: { gt: new Date(), gte: window.gte, lt: window.lt },
    },
    orderBy: { startsAt: "asc" },
    select: {
      id: true,
      startsAt: true,
      endsAt: true,
      timezone: true,
      status: true,
      pointId: true,
      instructorUserId: true,
      bookings: { where: { status: "BOOKED" }, select: { userId: true } },
      waitlist: { where: { status: { in: ["WAITING", "OFFERED"] } }, select: { userId: true } },
    },
  });

  const slots = rows.filter(
    (r) =>
      rangeContains(slotLocalDay(r.startsAt, r.timezone), from, to) &&
      // Участок по точкам сужает и пачку: иначе кладовщик одной точки снял бы занятия
      // чужого зала (правило BE).
      pointScopeAllows(g.scope, r.pointId),
  );
  return { ok: true as const, offer, slots };
}

export async function cancelClassSlotRange(input: {
  companyId: string;
  productId: string;
  from: string;
  to: string;
  reason: string;
}): Promise<{ ok: true; cancelled: number; notified: number } | Fail<RangeCancelReason>> {
  const g = await scheduleGate(input.companyId);
  if (!g.userId) return { ok: false, reason: "unauth" };
  if (!g.company || !g.canEdit) return { ok: false, reason: "forbidden" };
  const range = validateRange(input.from, input.to);
  if (!range.ok) return { ok: false, reason: range.reason };
  const reason = input.reason.trim();
  if (reason.length < MIN_REASON) return { ok: false, reason: "reason_required" };

  const picked = await pickSlotsInRange(g, input.productId, range.value.from, range.value.to);
  if (!picked.ok) return { ok: false, reason: picked.reason };
  if (picked.slots.length === 0) return { ok: false, reason: "range_empty" };
  if (picked.slots.length > MAX_RANGE_CANCEL) return { ok: false, reason: "too_many" };

  const ids = picked.slots.map((s) => s.id);
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.classSlot.updateMany({
      where: { id: { in: ids }, status: "SCHEDULED" },
      data: { status: "CANCELLED", cancelReason: reason, cancelledAt: now },
    });
    await tx.classBooking.updateMany({
      where: { slotId: { in: ids }, status: "BOOKED" },
      data: { status: "CANCELLED", cancelledAt: now, cancelledBySeller: true },
    });
    await tx.classWaitlist.updateMany({
      where: { slotId: { in: ids }, status: { in: ["WAITING", "OFFERED"] } },
      data: { status: "EXPIRED", holdUntil: null },
    });
    // Посещения абонементов возвращаются по всем снятым занятиям — человек не виноват,
    // что студия закрылась на праздники (правило DJ, то же, что у одиночной отмены).
    const visits = await tx.passVisit.findMany({
      where: { slotId: { in: ids }, revertedAt: null },
      select: { id: true, passId: true },
    });
    for (const v of visits) {
      const reverted = await tx.passVisit.updateMany({
        where: { id: v.id, revertedAt: null },
        data: { revertedAt: now, revertReason: AUTO_REVERT_REASONS[1] },
      });
      if (reverted.count > 0) {
        await tx.pass.update({ where: { id: v.passId }, data: { usedVisits: { decrement: 1 } } });
      }
    }
  });

  await logCompanyAction({
    companyId: g.company.id,
    actorUserId: g.userId,
    action: "CLASS_SLOTS_CANCELLED",
    subject: `${picked.offer.product.name} · ${range.value.from}…${range.value.to} · ${picked.slots.length}`,
  });

  // Одна весть на человека, а не весть на занятие: пачка из восьми занятий у пяти
  // записавшихся — сорок писем об одном решении студии (правило BG/BP/BQ).
  const perUser = new Map<string, number>();
  for (const slot of picked.slots) {
    for (const b of slot.bookings) perUser.set(b.userId, (perUser.get(b.userId) ?? 0) + 1);
  }
  await notifySlotsCancelledBatch({
    perUser,
    productName: picked.offer.product.name,
    companyName: picked.offer.company.displayName,
    from: range.value.from,
    to: range.value.to,
    reason,
  });
  const waiting = new Set<string>();
  for (const slot of picked.slots) for (const w of slot.waitlist) waiting.add(w.userId);
  if (waiting.size > 0) {
    await notifyWaitlistCancelled({
      userIds: [...waiting],
      productName: picked.offer.product.name,
      companyName: picked.offer.company.displayName,
      slot: picked.slots[0],
      reason,
    });
  }

  try {
    const { cancelReferralsForSlots } = await import("@/lib/referrals/attach");
    await cancelReferralsForSlots(ids, "purchase_cancelled");
  } catch (e) {
    console.error("referral_cancel_on_range_failed", e);
  }

  revalidatePath(`/cabinet/companies/${g.company.id}/classes`);
  return { ok: true, cancelled: picked.slots.length, notified: perUser.size };
}

/**
 * Встать в лист ожидания (слайс EA).
 *
 * Лист — очередь на **освободившееся** место, поэтому встают в него только там, где мест
 * нет: при свободном месте надо записываться, и правило отвечает это словами.
 */
export async function joinClassWaitlist(input: {
  slotId: string;
}): Promise<{ ok: true; position: number } | Fail<WaitlistReason>> {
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
      offer: {
        select: {
          status: true,
          recallHoldAt: true,
          accessRevokedAt: true,
          exportHoldAt: true,
          licenseHoldAt: true,
          company: { select: { status: true, suspendedAt: true, deletedAt: true } },
          product: { select: { publishedAt: true, suspendedAt: true, deletedAt: true, mergedIntoId: true, slug: true } },
        },
      },
    },
  });
  if (!slot) return { ok: false, reason: "not_found" };
  // Видимость та же, что у записи: снятое надзором предприятие и черновой паспорт
  // очередей не предлагают.
  if (!offerVisible(slot.offer, slot.offer.company, slot.offer.product)) return { ok: false, reason: "not_found" };

  const [mine, myEntry, userEntries, slotEntries] = await Promise.all([
    prisma.classBooking.findUnique({
      where: { slotId_userId: { slotId: slot.id, userId } },
      select: { status: true },
    }),
    prisma.classWaitlist.findUnique({
      where: { slotId_userId: { slotId: slot.id, userId } },
      select: { id: true, status: true },
    }),
    prisma.classWaitlist.count({
      where: { userId, status: { in: ["WAITING", "OFFERED"] }, slot: { status: "SCHEDULED", startsAt: { gt: new Date() } } },
    }),
    prisma.classWaitlist.count({ where: { slotId: slot.id, status: { in: ["WAITING", "OFFERED"] } } }),
  ]);

  const allowed = waitlistAllowed(slot, {
    now: new Date(),
    alreadyBooked: Boolean(mine && mine.status !== "CANCELLED"),
    alreadyWaiting: Boolean(myEntry && (myEntry.status === "WAITING" || myEntry.status === "OFFERED")),
    userEntries,
    slotEntries,
  });
  if (!allowed.ok) return { ok: false, reason: allowed.reason };

  // Строка **не удаляется** при уходе (по ней читается, кому место предлагалось), поэтому
  // возвращение в очередь это обновление прежней строки с новым временем постановки:
  // ушедший и вернувшийся встаёт в конец, а не на своё прежнее место.
  const now = new Date();
  if (myEntry) {
    await prisma.classWaitlist.update({
      where: { id: myEntry.id },
      data: { status: "WAITING", createdAt: now, offeredAt: null, holdUntil: null, leftAt: null },
    });
  } else {
    await prisma.classWaitlist.create({ data: { slotId: slot.id, userId } });
  }

  revalidatePath(`/product/${slot.offer.product.slug}`);
  revalidatePath("/cabinet/classes");
  return { ok: true, position: slotEntries + 1 };
}

/** Уйти из очереди. Строка остаётся: по ней читается, кому место предлагалось. */
export async function leaveClassWaitlist(input: {
  entryId: string;
}): Promise<{ ok: true } | Fail<"not_waiting">> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };
  const entry = await prisma.classWaitlist.findUnique({
    where: { id: input.entryId },
    select: { id: true, userId: true, status: true, slotId: true, slot: { select: { id: true, status: true, startsAt: true, bookedSeats: true } } },
  });
  if (!entry || entry.userId !== userId) return { ok: false, reason: "not_found" };
  if (entry.status !== "WAITING" && entry.status !== "OFFERED") return { ok: false, reason: "not_waiting" };

  const now = new Date();
  let handoff: { userId: string; holdUntil: Date } | null = null;
  const wasOffered = entry.status === "OFFERED";
  await prisma.$transaction(async (tx) => {
    const left = await tx.classWaitlist.updateMany({
      where: { id: entry.id, status: { in: ["WAITING", "OFFERED"] } },
      data: { status: "LEFT", leftAt: now, holdUntil: null },
    });
    if (left.count === 0) return;
    // Ушёл тот, кому место было обещано — значит место снова свободно: идёт следующему
    // или возвращается в слот. Ждущий, просто покинувший очередь, мест не держал.
    if (wasOffered) {
      const seat = await handoffSeat(tx, entry.slot, now);
      if (seat.kind === "offered") {
        handoff = { userId: seat.userId, holdUntil: seat.holdUntil };
      } else {
        await tx.classSlot.update({
          where: { id: entry.slot.id },
          data: { bookedSeats: { decrement: entry.slot.bookedSeats > 0 ? 1 : 0 } },
        });
      }
    }
  });

  if (handoff) {
    const seat: { userId: string; holdUntil: Date } = handoff;
    const full = await prisma.classSlot.findUnique({
      where: { id: entry.slot.id },
      select: {
        startsAt: true,
        endsAt: true,
        timezone: true,
        product: { select: { name: true } },
        company: { select: { displayName: true } },
      },
    });
    if (full) {
      await notifyWaitlistOffer({
        userId: seat.userId,
        productName: full.product.name,
        companyName: full.company.displayName,
        slot: full,
        holdUntil: seat.holdUntil,
      });
    }
  }

  revalidatePath("/cabinet/classes");
  return { ok: true };
}

/**
 * Занять обещанное место (слайс EA).
 *
 * `bookedSeats` **не меняется**: место уже числится занятым с мгновения передачи. Гонку
 * двух нажатий и истёкшее на секунду удержание снимает условный `updateMany` — иначе
 * человек молча получил бы запись на место, которое ушло следующему.
 */
export async function acceptClassWaitlistOffer(input: {
  entryId: string;
}): Promise<{ ok: true; ticket: string } | Fail<"offer_expired" | "already_booked">> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };
  const entry = await prisma.classWaitlist.findUnique({
    where: { id: input.entryId },
    select: {
      id: true,
      userId: true,
      status: true,
      holdUntil: true,
      slot: {
        select: {
          id: true,
          status: true,
          startsAt: true,
          capacity: true,
          bookedSeats: true,
          offer: { select: { product: { select: { slug: true } } } },
        },
      },
    },
  });
  if (!entry || entry.userId !== userId) return { ok: false, reason: "not_found" };
  if (!offerAcceptable(entry, entry.slot, new Date())) return { ok: false, reason: "offer_expired" };

  const existing = await prisma.classBooking.findUnique({
    where: { slotId_userId: { slotId: entry.slot.id, userId } },
    select: { id: true, status: true },
  });
  if (existing && existing.status !== "CANCELLED") return { ok: false, reason: "already_booked" };

  const token = generateTicketToken();
  const now = new Date();
  try {
    await prisma.$transaction(async (tx) => {
      const taken = await tx.classWaitlist.updateMany({
        where: { id: entry.id, status: "OFFERED", holdUntil: { gt: now } },
        data: { status: "CONVERTED", holdUntil: null },
      });
      if (taken.count === 0) throw new Error("offer_expired");
      if (existing) {
        await tx.classBooking.update({
          where: { id: existing.id },
          data: {
            status: "BOOKED",
            ticketHash: hashTicketToken(token),
            cancelledAt: null,
            cancelledBySeller: false,
            lateCancel: false,
            markedAt: null,
            markedById: null,
            remindedAt: null,
          },
        });
      } else {
        await tx.classBooking.create({
          data: { slotId: entry.slot.id, userId, ticketHash: hashTicketToken(token) },
        });
      }
    });
  } catch (e) {
    if (e instanceof Error && e.message === "offer_expired") return { ok: false, reason: "offer_expired" };
    throw e;
  }

  revalidatePath(`/product/${entry.slot.offer.product.slug}`);
  revalidatePath("/cabinet/classes");
  return { ok: true, ticket: token };
}

/**
 * Показать или скрыть **своё имя** у записи (слайс FL, решение B2).
 *
 * Своё согласие человек отзывает всегда — это его данные, — а имя читается на момент
 * показа, поэтому отзыв действует тем же запросом (правило FJ о согласиях DD). Чужая
 * запись читается как несуществующая (правило DH).
 */
export async function setBookingNameSharing(
  bookingIdRaw: unknown,
  share: unknown,
): Promise<{ ok: true; shared: boolean } | Fail<"no_name">> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };
  const bookingId = typeof bookingIdRaw === "string" ? bookingIdRaw.trim() : "";
  if (!bookingId) return { ok: false, reason: "not_found" };

  const booking = await prisma.classBooking.findFirst({
    where: { id: bookingId, userId },
    select: { id: true, user: { select: { firstName: true, lastName: true, name: true } } },
  });
  if (!booking) return { ok: false, reason: "not_found" };
  const wanted = share === true;
  // Согласие показать то, чего нет, ничего не даёт: у записи без имени в профиле
  // переключателя нет вовсе, а прямой вызов отвечает словами (правило BI).
  if (wanted && !nameShareable(booking.user)) return { ok: false, reason: "no_name" };

  await prisma.classBooking.update({
    where: { id: booking.id },
    data: { nameSharedAt: wanted ? new Date() : null },
  });
  revalidatePath("/", "layout");
  return { ok: true, shared: wanted };
}

/**
 * Приватная заметка студии об ученике (слайс FL). Правит тот, кто ведёт занятие:
 * назначенный инструктор своего слота или носитель `classes: EDIT` — тот же гейт, что у
 * отметки прихода. Строка одна на пару «предприятие × ученик» и правится.
 *
 * **Ученик её в кабинете не видит, но получает в выгрузке своих данных** (FG) — и это
 * сказано на экране: приватных от самого человека данных о человеке не бывает.
 */
export async function setStudentNote(input: {
  slotId: string;
  studentUserId: string;
  body: string;
}): Promise<{ ok: true } | Fail<StudentNoteReason>> {
  const booking = await prisma.classBooking.findUnique({
    where: { slotId_userId: { slotId: input.slotId, userId: input.studentUserId } },
    select: {
      slot: {
        select: {
          id: true,
          companyId: true,
          pointId: true,
          instructorUserId: true,
          product: { select: { name: true } },
        },
      },
      user: { select: { id: true, username: true } },
    },
  });
  if (!booking) return { ok: false, reason: "not_found" };
  const slot = booking.slot;
  const g = await scheduleGate(slot.companyId);
  if (!g.userId) return { ok: false, reason: "unauth" };
  if (!g.company) return { ok: false, reason: "forbidden" };
  if (!slotManagedBy(slot, { userId: g.userId, canEdit: g.canEdit })) return { ok: false, reason: "forbidden" };
  if (!pointScopeAllows(g.scope, slot.pointId)) return { ok: false, reason: "forbidden" };

  const check = validateStudentNote(typeof input.body === "string" ? input.body : "");
  if (!check.ok) return { ok: false, reason: check.reason };

  await prisma.classStudentNote.upsert({
    where: { companyId_studentUserId: { companyId: slot.companyId, studentUserId: booking.user.id } },
    create: {
      companyId: slot.companyId,
      studentUserId: booking.user.id,
      body: check.body,
      authorUserId: g.userId,
    },
    update: { body: check.body, authorUserId: g.userId },
  });
  await logCompanyAction({
    companyId: slot.companyId,
    actorUserId: g.userId,
    action: "CLASS_STUDENT_NOTE_SET",
    subject: `@${booking.user.username ?? "—"}`,
  });
  revalidatePath(`/cabinet/companies/${slot.companyId}/classes/${slot.id}`);
  return { ok: true };
}

/** Убрать заметку — своей кнопкой: пустой текст отказывается, а не стирает (правило BW). */
export async function clearStudentNote(input: {
  slotId: string;
  studentUserId: string;
}): Promise<{ ok: true } | Fail<never>> {
  const booking = await prisma.classBooking.findUnique({
    where: { slotId_userId: { slotId: input.slotId, userId: input.studentUserId } },
    select: {
      slot: { select: { id: true, companyId: true, pointId: true, instructorUserId: true } },
      user: { select: { id: true, username: true } },
    },
  });
  if (!booking) return { ok: false, reason: "not_found" };
  const slot = booking.slot;
  const g = await scheduleGate(slot.companyId);
  if (!g.userId) return { ok: false, reason: "unauth" };
  if (!g.company) return { ok: false, reason: "forbidden" };
  if (!slotManagedBy(slot, { userId: g.userId, canEdit: g.canEdit })) return { ok: false, reason: "forbidden" };
  if (!pointScopeAllows(g.scope, slot.pointId)) return { ok: false, reason: "forbidden" };

  await prisma.classStudentNote.deleteMany({
    where: { companyId: slot.companyId, studentUserId: booking.user.id },
  });
  await logCompanyAction({
    companyId: slot.companyId,
    actorUserId: g.userId,
    action: "CLASS_STUDENT_NOTE_CLEARED",
    subject: `@${booking.user.username ?? "—"}`,
  });
  revalidatePath(`/cabinet/companies/${slot.companyId}/classes/${slot.id}`);
  return { ok: true };
}

/**
 * Похвала ученику за занятие (слайс HQ, ТЗ: «звёздочка или отметка-поощрение — видна
 * самому человеку в его кабинете»).
 *
 * Ставит тот, кто ведёт занятие, — `slotManagedBy`, тот же гейт, что у отметки прихода и
 * заметки (FL). Хвалить можно только за **посещённое** занятие: похвала относится к работе
 * на нём, и отметить того, кого не видели, значило бы сказать неправду (правило BD).
 *
 * Весть не шлём отсюда: поставленная до благодарности похвала уходит внутри неё, поздняя —
 * своей вестью из прогона (`runClassThanks`). Два письма об одном занятии это спам
 * (правила BG, BP, BQ).
 */
export async function setClassPraise(input: {
  bookingId: string;
  note?: string | null;
}): Promise<{ ok: true } | Fail<PraiseReason>> {
  const booking = await prisma.classBooking.findUnique({
    where: { id: input.bookingId },
    select: {
      id: true,
      status: true,
      slot: { select: { id: true, companyId: true, pointId: true, instructorUserId: true } },
      user: { select: { username: true } },
    },
  });
  if (!booking) return { ok: false, reason: "not_found" };
  const slot = booking.slot;
  const g = await scheduleGate(slot.companyId);
  if (!g.userId) return { ok: false, reason: "unauth" };
  if (!g.company) return { ok: false, reason: "forbidden" };
  if (!slotManagedBy(slot, { userId: g.userId, canEdit: g.canEdit })) return { ok: false, reason: "forbidden" };
  if (!pointScopeAllows(g.scope, slot.pointId)) return { ok: false, reason: "forbidden" };
  if (!praiseAllowed(booking)) return { ok: false, reason: "not_attended" };

  const parsed = parsePraiseNote(typeof input.note === "string" ? input.note : null);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };

  await prisma.classBooking.update({
    where: { id: booking.id },
    data: { praisedAt: new Date(), praiseById: g.userId, praiseNote: parsed.note },
  });
  await logCompanyAction({
    companyId: slot.companyId,
    actorUserId: g.userId,
    action: "CLASS_PRAISE_SET",
    subject: `@${booking.user.username ?? "—"}`,
  });
  revalidatePath(`/cabinet/companies/${slot.companyId}/classes/${slot.id}`);
  return { ok: true };
}

/**
 * Снять похвалу. Отдельная дверь, а не «пустая отметка»: два пути к одному состоянию
 * означали бы, что отметка исчезла молча (правило BW). Штамп вести **не снимаем** —
 * сказанное человеку сказано, и переписывать это задним числом нельзя.
 */
export async function clearClassPraise(input: { bookingId: string }): Promise<{ ok: true } | Fail<never>> {
  const booking = await prisma.classBooking.findUnique({
    where: { id: input.bookingId },
    select: {
      id: true,
      slot: { select: { id: true, companyId: true, pointId: true, instructorUserId: true } },
      user: { select: { username: true } },
    },
  });
  if (!booking) return { ok: false, reason: "not_found" };
  const slot = booking.slot;
  const g = await scheduleGate(slot.companyId);
  if (!g.userId) return { ok: false, reason: "unauth" };
  if (!g.company) return { ok: false, reason: "forbidden" };
  if (!slotManagedBy(slot, { userId: g.userId, canEdit: g.canEdit })) return { ok: false, reason: "forbidden" };
  if (!pointScopeAllows(g.scope, slot.pointId)) return { ok: false, reason: "forbidden" };

  await prisma.classBooking.update({
    where: { id: booking.id },
    data: { praisedAt: null, praiseById: null, praiseNote: null },
  });
  await logCompanyAction({
    companyId: slot.companyId,
    actorUserId: g.userId,
    action: "CLASS_PRAISE_CLEARED",
    subject: `@${booking.user.username ?? "—"}`,
  });
  revalidatePath(`/cabinet/companies/${slot.companyId}/classes/${slot.id}`);
  return { ok: true };
}

/**
 * Принять наличные по записи (слайс FZ).
 *
 * Вправе носитель права `sales` **или назначенный инструктор занятия**: он стоит у двери
 * и уже отмечает приход (FL), а требовать для денег второго человека значит, что деньги
 * не примет никто. Дверь узкая по построению: только эта запись и только её сумма —
 * свободной кассы инструктор не получает.
 *
 * Чек пишет касса (CK) тем же ядром, что нажатие кассира: строки идут в ту же отчётность
 * (CL), тот же API (EM) и те же события (CO).
 */
export async function acceptClassCash(input: {
  bookingId: string;
}): Promise<
  | { ok: true; number: number; amount: number; currency: string }
  | Fail<"already_paid" | "booking_cancelled" | "slot_cancelled" | "not_cash" | "price_not_public" | "sale_failed">
> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };

  const booking = await prisma.classBooking.findUnique({
    where: { id: input.bookingId },
    select: {
      id: true,
      status: true,
      payMethod: true,
      paidAt: true,
      slot: { select: { id: true, status: true, companyId: true, pointId: true, instructorUserId: true } },
    },
  });
  if (!booking) return { ok: false, reason: "not_found" };

  const { company, permissions, pointScope } = await getViewerCompanyById(booking.slot.companyId);
  if (!company || company.suspendedAt || company.deletedAt) return { ok: false, reason: "not_found" };
  if (!pointScopeAllows(pointScope, booking.slot.pointId)) return { ok: false, reason: "forbidden" };

  const allowed = cashAcceptAllowed(
    { status: booking.status, payMethod: booking.payMethod, paidAt: booking.paidAt },
    { status: booking.slot.status === "SCHEDULED" ? "SCHEDULED" : "CANCELLED" },
    {
      canSell: canEditSection(permissions, "sales"),
      managesSlot: slotManagedBy(booking.slot, { userId, canEdit: canEditSection(permissions, "classes") }),
    },
  );
  if (!allowed.ok) {
    return { ok: false, reason: allowed.reason === "forbidden" ? "forbidden" : allowed.reason };
  }

  const { recordClassPayment } = await import("@/lib/classes/pay-write");
  const paid = await recordClassPayment({
    bookingId: booking.id,
    method: "CASH",
    payment: "CASH",
    actorUserId: userId,
    // Покупатель известен: он вошёл, чтобы записаться, — чек появляется в его кабинете
    // сам, и письма с чеком не нужно (решение 8 спеки).
    buyerUserId: await bookingOwner(booking.id),
  });
  if (!paid.ok) {
    if (paid.reason === "not_found" || paid.reason === "offer_missing") return { ok: false, reason: "not_found" };
    return { ok: false, reason: paid.reason };
  }

  await logCompanyAction({
    companyId: booking.slot.companyId,
    actorUserId: userId,
    action: "CLASS_CASH_TAKEN",
    subject: `#${paid.number}`,
    meta: { amount: paid.amount, currency: paid.currency, bookingId: booking.id },
  });

  revalidatePath(`/cabinet/companies/${booking.slot.companyId}/classes/${booking.slot.id}`);
  revalidatePath("/cabinet/classes");
  return { ok: true, number: paid.number, amount: paid.amount, currency: paid.currency };
}

/** Кому принадлежит запись: чек привязывается к покупателю сразу (решение 8 спеки FZ). */
async function bookingOwner(bookingId: string): Promise<string | null> {
  const row = await prisma.classBooking.findUnique({ where: { id: bookingId }, select: { userId: true } });
  return row?.userId ?? null;
}
