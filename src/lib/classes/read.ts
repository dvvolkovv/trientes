/**
 * Выборки расписания занятий (слайс DI). Правило видимости одно — `offerVisible` плюс
 * `PUBLIC_COMPANY`: публичное расписание не должно называть продавца, которого на
 * витрине нет (то же, что в «где взять»).
 */
import { placeWithRoom } from "@/lib/classes/room";
import { prisma } from "@/lib/prisma";
import { BRAND_QR_SELECT } from "@/lib/brand-qr";
import { PUBLIC_COMPANY } from "@/lib/company-visibility";
import { VISIBLE_PRODUCT } from "@/lib/products/read";
import { SELLABLE_OFFER, offerVisible } from "@/lib/products/offers-rules";
import { instructorNamed } from "@/lib/specialists/company-link";
import { specialistDisplayName } from "@/lib/specialists/read";
import { PUBLIC_SLOTS_SHOWN, seatsLeft, sessionPrice, sessionUnits } from "@/lib/classes/rules";
import { availableSpan, spanChain } from "@/lib/classes/span";
import { payMethodsFor } from "@/lib/classes/payment";
import { livePlatformLabel, liveUrlOf, opensMinutesOf } from "@/lib/classes/live";
import { attrValueOf, pickAttributes } from "@/lib/products/variants";
import { doneCount, homeworkView, type HomeworkView } from "@/lib/classes/homework";

/**
 * Паспорт занятия для «моих записей» и билета: название, адрес и характеристики — свои и
 * модели. Из характеристик человеку нужно одно — «что взять с собой» (слайс FI); правило
 * «какой список действует» одно на проект (`pickAttributes`, DT).
 */
const BOOKING_PRODUCT_SELECT = {
  name: true,
  kind: true,
  slug: true,
  attributes: true,
  parent: { select: { attributes: true } },
} as const;

/** «Что взять с собой» у записи: своё поле вида, иначе модели (слайс FI). */
export function bringWithOf(product: {
  attributes: unknown;
  parent?: { attributes: unknown } | null;
}): string | null {
  return attrValueOf(pickAttributes(product.attributes, product.parent?.attributes ?? null), "bringWith");
}

/** Пустой человек: `specialistDisplayName` зовётся и там, где инструктора нет вовсе. */
const EMPTY_NAME = { firstName: null, lastName: null, name: null, username: null } as const;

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
  capacity: number | null;
  /** `null` — мест без ограничения (слайс DZ), а не «мест нет». */
  seatsLeft: number | null;
  online: boolean;
  /**
   * Онлайн live наружу: платформа и правило раскрытия (слайс DZ). **Самой ссылки здесь
   * нет и быть не может** — она есть сама услуга, и публичная страница её не несёт.
   */
  live: { platformLabel: string | null; opensMin: number; hasUrl: boolean } | null;
  placeName: string | null;
  placeCity: string | null;
  pointId: string | null;
  /**
   * Инструктор назван покупателю только при двух согласиях (`instructorNamed`, DD):
   * имя человека на публичной странице — публикация его имени, и одного решения
   * предприятия тут мало.
   */
  instructorName: string | null;
  instructorUsername: string | null;
  note: string | null;
  /**
   * Срок своевременной отмены и правила продавца словами (слайс EA). Человек видит их
   * **до** записи: срок, о котором узнаёшь при отмене, сроком не является.
   */
  cancelCutoffHours: number | null;
  cancelPolicy: string | null;
  /** Что продавец обещает при отмене **со своей стороны** (ТЗ WPP 12.6, слайс EJ). */
  providerCancelTerms: string | null;
  /** Сколько человек ждёт освободившееся место. Ноль — очереди нет. */
  waiting: number;
  /** Принимает ли предприятие онлайн-оплату этой записи (слайс FZ). */
  canPayOnline: boolean;
  /** Принимает ли продавец оплату на входе (слайс IY). */
  canPayCash: boolean;
  /**
   * Длины на выбор (слайс JM): сколько сеансов подряд можно взять с этого, конец и цена
   * каждой. Один вариант — выбора нет (продавец не разрешил или соседи заняты).
   */
  spans: { n: number; endsAt: Date; price: number }[];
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
  liveUrl: true,
  note: true,
  status: true,
  instructorUserId: true,
  room: true,
  spanCount: true,
  mergedIntoId: true,
  pointId: true,
  point: { select: { id: true, name: true, city: true, status: true, suspendedAt: true, deletedAt: true } },
  instructor: {
    select: {
      id: true,
      name: true,
      firstName: true,
      lastName: true,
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
      accessRevokedAt: true,
      exportHoldAt: true,
      licenseHoldAt: true,
      liveUrl: true,
      liveOpensMin: true,
      livePlatform: true,
      livePlatformCustom: true,
      cancelCutoffHours: true,
      cancelPolicy: true,
      providerCancelTerms: true,
      /** Режим цены (ER): у договорной платить по позиции нечего (слайс FZ). */
      priceMode: true,
      payAtEntry: true,
      sessionMaxSpan: true,
      company: {
        select: {
          id: true,
          displayName: true,
          logoUrl: true,
          status: true,
          suspendedAt: true,
          deletedAt: true,
          /** Приём платежей предприятия (CP): им решается, есть ли онлайн-оплата записи. */
          payLink: { select: { linkId: true, unit: true, coinSymbol: true, hiddenAt: true } },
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
/**
 * Условие «это занятие видно покупателю». Вынесено из `readProductSchedule` (слайс FV),
 * чтобы счётчик для главного действия карточки и сам список считали **одно и то же**:
 * кнопка «Записаться» есть ровно тогда, когда в разделе расписания есть хоть одна
 * строка (правило BI; у числа один автор, BI).
 */
function publicSlotWhere(productId: string, now: Date) {
  return {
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
}

/** Сколько занятий впереди — для главного действия карточки (слайс FV). */
export async function countPublicSlots(productId: string): Promise<number> {
  return prisma.classSlot.count({ where: publicSlotWhere(productId, new Date()) });
}

export async function readProductSchedule(
  productId: string,
  take: number = PUBLIC_SLOTS_SHOWN,
): Promise<{ slots: PublicSlot[]; more: number }> {
  const now = new Date();
  const where = publicSlotWhere(productId, now);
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

  // Очередь на место (слайс EA) — одним `groupBy` на всю выборку, а не запросом на строку:
  // у студии расписание на месяц это сотня слотов (дефект производительности AD).
  const waitingRows = rows.length
    ? await prisma.classWaitlist.groupBy({
        by: ["slotId"],
        where: { slotId: { in: rows.map((r) => r.id) }, status: { in: ["WAITING", "OFFERED"] } },
        _count: { _all: true },
      })
    : [];
  const waitingOf = new Map(waitingRows.map((w) => [w.slotId, w._count._all]));

  // Соседи для склейки (слайс JM) — одним запросом на все предложения с выбором длины:
  // цепочка может уходить за пределы показанных строк.
  const spanOffers = [...new Set(rows.filter((r) => (r.offer.sessionMaxSpan ?? 0) > 1).map((r) => r.offerId))];
  const spanPool = spanOffers.length
    ? await prisma.classSlot.findMany({
        where: { offerId: { in: spanOffers }, status: "SCHEDULED", mergedIntoId: null, startsAt: { gt: now } },
        orderBy: [{ startsAt: "asc" }],
        take: 2000,
        select: {
          id: true,
          offerId: true,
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
      })
    : [];
  const spansOf = (r: (typeof rows)[number]): { n: number; endsAt: Date; price: number }[] => {
    const one = { n: 1, endsAt: r.endsAt, price: sessionPrice(Number(r.offer.price), sessionUnits(r.offer.unit, r.startsAt, r.endsAt, r.spanCount)) };
    const max = r.offer.sessionMaxSpan ?? null;
    if (!max || max < 2) return [one];
    const pool = spanPool.filter((p) => p.offerId === r.offerId);
    const avail = availableSpan(r, pool, max);
    const out = [one];
    for (let n = 2; n <= avail; n += 1) {
      const chain = spanChain(r, pool, n);
      if (!chain) break;
      const end = chain[chain.length - 1].endsAt;
      out.push({ n, endsAt: end, price: sessionPrice(Number(r.offer.price), sessionUnits(r.offer.unit, r.startsAt, end, n)) });
    }
    return out;
  };

  const slots = rows
    .filter((r) => offerVisible(r.offer, r.offer.company, r.offer.product))
    // Зал, снятый надзором или удалённый, занятие не представляет: место названо было бы
    // ложно, а молчать о месте нельзя — человеку надо прийти.
    .filter((r) => r.online || (r.point && !r.point.suspendedAt && !r.point.deletedAt && r.point.status === "APPROVED"))
    .map((r) => {
      // Имя названо при двух согласиях: человек включил профиль специалиста, а
      // предприятие — «может работать от имени компании» (DD). Предприятие здесь уже
      // публичное: таким его отобрал запрос.
      const named = instructorNamed({
        profileEnabled: Boolean(r.instructor?.specialistProfile?.enabled),
        canActForCompany: markOf.get(`${r.companyId}:${r.instructor?.id}`) ?? false,
        companyPublic: true,
      });
      return {
        id: r.id,
        offerId: r.offerId,
        companyId: r.companyId,
        companyName: r.offer.company.displayName,
        logoUrl: r.offer.company.logoUrl,
        // Цена сеанса (JF): у аренды «за час» двухчасовой сеанс стоит две цены часа.
        price: sessionPrice(Number(r.offer.price), sessionUnits(r.offer.unit, r.startsAt, r.endsAt, r.spanCount)),
        currency: r.offer.currency,
        unit: r.offer.unit,
        startsAt: r.startsAt,
        endsAt: r.endsAt,
        timezone: r.timezone,
        capacity: r.capacity,
        seatsLeft: seatsLeft(r),
        online: r.online,
        live: r.online
          ? {
              platformLabel: livePlatformLabel(r.offer.livePlatform, r.offer.livePlatformCustom),
              opensMin: opensMinutesOf(r.offer),
              // «Ссылка придёт за 15 минут» говорится только когда ссылка вообще есть:
              // иначе это обещание, которого продавец не давал (правило BI).
              hasUrl: Boolean(liveUrlOf(r, r.offer)),
            }
          : null,
        placeName: placeWithRoom(r.point?.name, r.room),
        placeCity: r.point?.city ?? null,
        pointId: r.point?.id ?? null,
        // Имя собирает одно правило на проект (`specialistDisplayName`): «фамилия и имя»
        // из профиля (BT) заполнены у большинства, а `name` — только у входа через
        // Google; читать лишь его значило бы молчать об имени, которое человек назвал.
        instructorName: named ? specialistDisplayName(r.instructor ?? EMPTY_NAME) || null : null,
        instructorUsername: named ? (r.instructor?.username ?? null) : null,
        note: r.note,
        cancelCutoffHours: r.offer.cancelCutoffHours,
        providerCancelTerms: r.offer.providerCancelTerms,
        cancelPolicy: r.offer.cancelPolicy,
        waiting: waitingOf.get(r.id) ?? 0,
        spans: spansOf(r),
        // Можно ли заплатить онлайн (слайс FZ). Правило одно (`payMethodsFor`) на экран и
        // на действие: вторая копия в браузере разошлась бы с первой.
        ...(() => {
          const m = payMethodsFor({
            price:
              r.offer.priceMode === "NEGOTIABLE" || r.offer.priceMode === "ON_REQUEST"
                ? null
                : {
                    amount: sessionPrice(Number(r.offer.price), sessionUnits(r.offer.unit, r.startsAt, r.endsAt, r.spanCount)),
                    currency: r.offer.currency,
                  },
            payLink: r.offer.company.payLink,
            hasPass: false,
            cashAllowed: r.offer.payAtEntry,
          });
          // Оплата на входе (слайс IY): продавец вправе принимать только онлайн.
          return { canPayOnline: m.online, canPayCash: m.cash };
        })(),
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
  capacity: number | null;
  bookedSeats: number;
  status: "SCHEDULED" | "CANCELLED";
  cancelReason: string | null;
  online: boolean;
  /** Ссылка этого занятия — продавцу видна всегда: он её и завёл. */
  liveUrl: string | null;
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
      // Поглощённый склейкой сеанс (слайс JM) — часть чужой записи, а не отменённое
      // занятие: продавцу его не показываем, иначе он читался бы как отмена.
      mergedIntoId: null,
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
      liveUrl: true,
      note: true,
      room: true,
      point: { select: { id: true, name: true } },
      instructor: { select: { id: true, name: true, firstName: true, lastName: true, username: true } },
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
    liveUrl: r.liveUrl,
    pointId: r.point?.id ?? null,
    placeName: placeWithRoom(r.point?.name, r.room),
    instructorUserId: r.instructor?.id ?? null,
    instructorName: specialistDisplayName(r.instructor ?? EMPTY_NAME) || null,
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
      /// Когда в последний раз писали группе (слайс GZ): потолок — одна рассылка в сутки.
      groupMessageAt: true,
      online: true,
      liveUrl: true,
      note: true,
      instructorUserId: true,
      offer: {
        select: {
          liveUrl: true,
          liveOpensMin: true,
          livePlatform: true,
          livePlatformCustom: true,
          cancelCutoffHours: true,
          cancelPolicy: true,
        },
      },
      point: { select: { id: true, name: true, city: true } },
      instructor: { select: { name: true, firstName: true, lastName: true, username: true } },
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
          lateCancel: true,
          /// Своё напоминание (слайс GZ): штамп отдельный от автоматического (DZ).
          manualRemindedAt: true,
          /// Согласие показать имя (слайс FL): читается **на момент показа**, снимка
          /// имени не делаем — он пережил бы отзыв согласия (правило FJ).
          nameSharedAt: true,
          user: {
            select: {
              id: true,
              username: true,
              name: true,
              firstName: true,
              lastName: true,
              /// Аватар (слайс GZ): он и имя входа — то, чем человек виден на площадке
              /// (решение BT, исключение GD), нового согласия на него не нужно.
              image: true,
              /// Почта и телефон читаются, но **наружу их отдаёт только согласие**
              /// (`visibleContacts`): забытая проверка должна давать пустоту, а не утечку.
              email: true,
              phone: true,
            },
          },
          /// Покрыта ли запись абонементом (DJ) — наш же факт.
          passVisit: { take: 1, select: { id: true } },
          /// Оплата (слайс FZ): способ, снимок суммы и штамп. Деньги и приход — разные
          /// факты и две кнопки: человек платит и не приходит, приходит и не платит.
          payMethod: true,
          payAmount: true,
          payCurrency: true,
          paidAt: true,
          saleId: true,
          /// Похвала за это занятие (слайс HQ): отметка преподавателя, видная ученику и
          /// студии. Шкалы в ней нет — звёзды человеку отвергнуты решением B.
          praisedAt: true,
          praiseNote: true,
        },
      },
      /// Очередь (слайс EA): продавцу видно, сколько людей ждёт и кто именно — `@именами
      /// входа`, как записавшиеся (наружу человек виден именем входа, решение BT).
      waitlist: {
        where: { status: { in: ["WAITING", "OFFERED"] } },
        orderBy: [{ createdAt: "asc" }],
        select: {
          id: true,
          status: true,
          createdAt: true,
          holdUntil: true,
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
      lateCancel: true,
      // Перенос (слайс EJ): непустое поле означает «перенос уже был» — больше одного
      // раза нельзя, и кнопки у такой записи нет вовсе (правило BI).
      movedFromSlotId: true,
      movedAt: true,
      /// Согласие показать преподавателю имя (слайс FL): переключатель у записи, и
      /// отзывается он всегда — это данные человека.
      nameSharedAt: true,
      /// Оплата (слайс FZ): способ, снимок цены и штамп подтверждения. Деньги и приход —
      /// разные факты, поэтому состояние оплаты показывается своей строкой.
      payMethod: true,
      payAmount: true,
      payCurrency: true,
      paidAt: true,
      saleId: true,
      /// Похвала преподавателя (слайс HQ). Видит её сам человек и студия, которая её
      /// поставила, — и больше никто: ни публичная карточка, ни билет (правило CK).
      praisedAt: true,
      praiseNote: true,
      /// Приход отмечен и покрытие абонементом — оба нужны правилам подарка (слайс HR):
      /// покрытый абонементом билет не дарится, иначе получатель ходит по чужому абонементу.
      markedAt: true,
      passVisit: { where: { revertedAt: null }, select: { id: true }, take: 1 },
      /// Домашние задания по этой записи (слайс HS) — **строкой-указателем**: текст,
      /// фото и отметка живут в нитке, и второй экран задания означал бы два места
      /// одного факта (правило CV, приём указателя BM).
      homeworkTasks: {
        select: { id: true, doneAt: true, message: { select: { threadId: true } } },
        orderBy: { createdAt: "desc" },
      },
      /// Заказ оплаты: по нему человек возвращается на страницу платежа, если закрыл её.
      shopOrders: { select: { number: true, status: true }, orderBy: { createdAt: "desc" }, take: 1 },
      slot: {
        select: {
          id: true,
          offerId: true,
          startsAt: true,
          endsAt: true,
          timezone: true,
          status: true,
          cancelReason: true,
          online: true,
          liveUrl: true,
          capacity: true,
          bookedSeats: true,
          spanCount: true,
          point: { select: { id: true, name: true, city: true } },
          product: { select: BOOKING_PRODUCT_SELECT },
          // Преподаватель (слайс FK): его имя и дверь «написать» открываются двумя
          // согласиями (`instructorNamed`, DD) — тем же правилом, которым имя названо в
          // публичном расписании и в строке оценки FJ.
          instructorUserId: true,
          companyId: true,
          instructor: {
            select: {
              id: true,
              name: true,
              firstName: true,
              lastName: true,
              username: true,
              specialistProfile: { select: { enabled: true } },
            },
          },
          offer: {
            select: {
              price: true,
              currency: true,
              // Онлайн live (слайс DZ): правило раскрытия считает `liveAccess`, и ссылка
              // попадает в разметку только когда окно открыто.
              liveUrl: true,
              liveOpensMin: true,
              livePlatform: true,
              livePlatformCustom: true,
              // Срок отмены (слайс EA): человек видит его **до** нажатия «Отменить», а не
              // узнаёт о последствиях после.
              cancelCutoffHours: true,
              cancelPolicy: true,
              // Что продавец обещает при отмене **со своей стороны** (слайс EJ): это
              // читает тот, у кого занятие сняли, и читать он должен не причину, а
              // обещание.
              providerCancelTerms: true,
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
            },
          },
        },
      },
    },
  });

  // Можно ли назвать преподавателя **сейчас**: членство читается одним запросом на всю
  // страницу, а не запросом на запись (дефект производительности AD).
  const teacherIds = [...new Set(rows.map((r) => r.slot.instructorUserId).filter((id): id is string => Boolean(id)))];
  const marks = teacherIds.length
    ? await prisma.companyMember.findMany({
        where: { userId: { in: teacherIds }, companyId: { in: rows.map((r) => r.slot.companyId) } },
        select: { userId: true, companyId: true, canActForCompany: true },
      })
    : [];
  const markOf = new Map(marks.map((m) => [`${m.companyId}:${m.userId}`, m.canActForCompany]));

  return rows.map((r) => {
    const teacher = r.slot.instructor;
    const named = instructorNamed({
      profileEnabled: Boolean(teacher?.specialistProfile?.enabled),
      canActForCompany: markOf.get(`${r.slot.companyId}:${teacher?.id}`) ?? false,
      companyPublic:
        r.slot.offer.company.status === "APPROVED" &&
        !r.slot.offer.company.suspendedAt &&
        !r.slot.offer.company.deletedAt,
    });
    return {
      ...r,
      /// Непусто **только** когда имя можно назвать: безымянный «преподаватель занятия» —
      /// должность, а не человек, и писать ему нельзя (решение FK, то же правило в FJ).
      instructor:
        named && teacher
          ? {
              userId: teacher.id,
              name: specialistDisplayName(teacher) || `@${teacher.username ?? ""}`,
              username: teacher.username,
            }
          : null,
    };
  });
}

/**
 * Мои очереди (слайс EA): где я жду место и где оно мне обещано.
 *
 * Прошедшие и закрытые строки не показываются: это не история человека, а служебное
 * состояние очереди — в отличие от записей, где прошедшее занятие есть его история.
 */
export async function readMyWaitlist(userId: string, take = 30) {
  return prisma.classWaitlist.findMany({
    where: {
      userId,
      status: { in: ["WAITING", "OFFERED"] },
      slot: { status: "SCHEDULED", startsAt: { gt: new Date() } },
    },
    orderBy: [{ slot: { startsAt: "asc" } }],
    take,
    select: {
      id: true,
      status: true,
      createdAt: true,
      holdUntil: true,
      slot: {
        select: {
          id: true,
          startsAt: true,
          endsAt: true,
          timezone: true,
          status: true,
          capacity: true,
          bookedSeats: true,
          online: true,
          point: { select: { name: true, city: true } },
          product: { select: { name: true, slug: true } },
          offer: {
            select: {
              price: true,
              currency: true,
              company: { select: { id: true, displayName: true } },
            },
          },
          // Место в очереди считается по живым строкам этого занятия (`queuePosition`):
          // обещанное кому-то место занимает первую позицию, иначе второй читал бы «вы
          // первый» при живом приглашении у другого.
          waitlist: {
            where: { status: { in: ["WAITING", "OFFERED"] } },
            select: { id: true, status: true, createdAt: true },
          },
        },
      },
    },
  });
}

/**
 * Билет по токену: читает тот, у кого ссылка (предъявитель, как копия чека CK).
 *
 * **Ссылки на трансляцию здесь нет по построению** (слайс DZ): билет открывает тот, у
 * кого URL, и ссылка уехала бы вместе со скриншотом. Вместо неё — платформа и правило
 * раскрытия, то есть ровно то, что и так напечатано на публичной странице; саму ссылку
 * записавшийся берёт в своём кабинете.
 */
export async function readBookingByTicket(hash: string) {
  const row = await prisma.classBooking.findUnique({
    where: { ticketHash: hash },
    select: {
      id: true,
      status: true,
      createdAt: true,
      markedAt: true,
      cancelledBySeller: true,
      /// Оплата (слайс FZ): полоса состояния на самом билете — её же смотрит человек у
      /// двери. Сумму показываем, адресов и чеков тут нет: билет — предъявитель.
      payMethod: true,
      payAmount: true,
      payCurrency: true,
      paidAt: true,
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
          liveUrl: true,
          instructorUserId: true,
          room: true,
          point: { select: { name: true, city: true } },
          product: { select: BOOKING_PRODUCT_SELECT },
          offer: {
            select: {
              liveOpensMin: true,
              livePlatform: true,
              livePlatformCustom: true,
              liveUrl: true,
              // Фирменный QR предприятия (слайс HD): код билета рисуется его цветом и
              // его знаком — это его билет, а не наш.
              company: { select: { id: true, displayName: true, ...BRAND_QR_SELECT } },
            },
          },
        },
      },
    },
  });
  if (!row) return null;
  const { offer, liveUrl, ...slot } = row.slot;
  const { liveUrl: offerLiveUrl, livePlatform, livePlatformCustom, liveOpensMin, ...offerRest } = offer;
  return {
    ...row,
    slot: {
      ...slot,
      offer: offerRest,
      live: slot.online
        ? {
            platformLabel: livePlatformLabel(livePlatform, livePlatformCustom),
            opensMin: opensMinutesOf({ liveOpensMin }),
            hasUrl: Boolean(liveUrlOf({ liveUrl }, { liveUrl: offerLiveUrl })),
          }
        : null,
    },
  };
}

/**
 * Куда можно перенести запись (ТЗ WPP 12.6, слайс EJ): будущие живые занятия **того же
 * предложения** со свободным местом. Один запрос на всю страницу, а не на строку:
 * у человека до пятидесяти записей, и запрос на каждую рисовал бы кабинет вдвое дольше
 * (дефект производительности AD).
 *
 * Отбор повторяет `rescheduleTargetAllowed`, но решающей проверкой остаётся она же в
 * действии: условие запроса — её ускорение, а не вторая копия правила.
 */
export async function readRescheduleTargets(
  bookings: readonly { id: string; slotId: string; offerId: string }[],
  take = 10,
): Promise<Map<string, { id: string; startsAt: Date; endsAt: Date; timezone: string }[]>> {
  const out = new Map<string, { id: string; startsAt: Date; endsAt: Date; timezone: string }[]>();
  const offerIds = [...new Set(bookings.map((b) => b.offerId))];
  if (offerIds.length === 0) return out;
  const slots = await prisma.classSlot.findMany({
    where: { offerId: { in: offerIds }, status: "SCHEDULED", startsAt: { gt: new Date() } },
    orderBy: { startsAt: "asc" },
    select: { id: true, offerId: true, startsAt: true, endsAt: true, timezone: true, capacity: true, bookedSeats: true },
    take: 200,
  });
  for (const b of bookings) {
    const rows = slots
      .filter((s) => s.offerId === b.offerId && s.id !== b.slotId)
      // Ёмкость `null` — мест без ограничения (слайс DZ), и такое занятие годно всегда.
      .filter((s) => s.capacity === null || s.capacity - s.bookedSeats > 0)
      .slice(0, take)
      .map((s) => ({ id: s.id, startsAt: s.startsAt, endsAt: s.endsAt, timezone: s.timezone }));
    if (rows.length > 0) out.set(b.id, rows);
  }
  return out;
}

/**
 * Чем дополнить список группы (слайс FL): сколько занятий этого предприятия человек уже
 * посетил и что студия о нём записала.
 *
 * Оба числа читаются **одним запросом на страницу**, а не запросом на строку: список
 * бывает на тридцать человек (дефект производительности AD). Посещённым считается
 * `ATTENDED` у этого предприятия, кроме текущего занятия.
 */
export async function readRosterExtras(input: {
  companyId: string;
  slotId: string;
  userIds: string[];
}): Promise<{
  visits: Map<string, number>;
  notes: Map<string, { body: string; updatedAt: Date; author: string | null }>;
  /// Согласие показать студии телефон и почту (слайс GZ) — пара «ученик × предприятие».
  contacts: Map<string, { sharedAt: Date | null; requestedAt: Date | null; revokedAt: Date | null }>;
  /// Когда человек был у этой студии в последний раз — одним запросом на страницу,
  /// а не запросом на строку (дефект производительности AD).
  lastVisit: Map<string, Date>;
}> {
  if (input.userIds.length === 0) {
    return { visits: new Map(), notes: new Map(), contacts: new Map(), lastVisit: new Map() };
  }
  const [attended, notes, shares, lastSeen] = await Promise.all([
    prisma.classBooking.groupBy({
      by: ["userId"],
      where: {
        userId: { in: input.userIds },
        status: "ATTENDED",
        slotId: { not: input.slotId },
        slot: { companyId: input.companyId },
      },
      _count: { _all: true },
    }),
    prisma.classStudentNote.findMany({
      where: { companyId: input.companyId, studentUserId: { in: input.userIds } },
      select: {
        studentUserId: true,
        body: true,
        updatedAt: true,
        author: { select: { username: true } },
      },
    }),
    prisma.studentContactShare.findMany({
      where: { companyId: input.companyId, studentUserId: { in: input.userIds } },
      select: { studentUserId: true, sharedAt: true, requestedAt: true, revokedAt: true },
    }),
    prisma.classBooking.groupBy({
      by: ["userId"],
      where: {
        userId: { in: input.userIds },
        status: "ATTENDED",
        slotId: { not: input.slotId },
        slot: { companyId: input.companyId },
      },
      _max: { markedAt: true },
    }),
  ]);
  const lastVisit = new Map<string, Date>();
  for (const row of lastSeen) {
    if (row._max.markedAt) lastVisit.set(row.userId, row._max.markedAt);
  }
  return {
    visits: new Map(attended.map((row) => [row.userId, row._count._all])),
    notes: new Map(
      notes.map((n) => [n.studentUserId, { body: n.body, updatedAt: n.updatedAt, author: n.author?.username ?? null }]),
    ),
    contacts: new Map(
      shares.map((r) => [r.studentUserId, { sharedAt: r.sharedAt, requestedAt: r.requestedAt, revokedAt: r.revokedAt }]),
    ),
    lastVisit,
  };
}

/**
 * Домашние задания этого занятия для рабочего листа (слайс HS).
 *
 * Одним запросом на страницу, а не запросом на задание (дефект производительности AD).
 * Состояние отметки читается на момент показа: снял ученик — счёт изменился тем же
 * запросом (приём согласий FJ).
 */
export async function readSlotHomework(slotId: string): Promise<
  {
    view: HomeworkView;
    author: string | null;
    total: number;
    done: number;
    /** Кто отметил — `@именами входа`: наружу человек виден именем входа (решение BT). */
    rows: { login: string; done: boolean; delivered: boolean }[];
  }[]
> {
  const rows = await prisma.classHomework.findMany({
    where: { slotId },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: {
      id: true,
      body: true,
      linkUrl: true,
      attachments: true,
      toGroup: true,
      createdAt: true,
      author: { select: { username: true } },
      tasks: {
        select: { doneAt: true, messageId: true, student: { select: { username: true } } },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  return rows.map((r) => ({
    view: homeworkView(r),
    author: r.author?.username ?? null,
    total: r.tasks.length,
    done: doneCount(r.tasks),
    // Не доставленное задание (нитка закрыта собеседником) — **своё** состояние, а не
    // «ожидает»: иначе счёт говорил бы, что человек не сделал, тогда как он его не
    // получал (правила BG и BK — пропущенного надо назвать).
    rows: r.tasks.map((t) => ({
      login: `@${t.student.username ?? "—"}`,
      done: t.doneAt !== null,
      delivered: t.messageId !== null,
    })),
  }));
}

/**
 * Сколько заданий по этому занятию задано сегодня — потолок считается **до** работы
 * (приём BC), и кнопка гаснет со словами, а не молчит (правило BG).
 */
export async function countHomeworkToday(slotId: string): Promise<number> {
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  return prisma.classHomework.count({ where: { slotId, createdAt: { gte: dayStart } } });
}
