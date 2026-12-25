/**
 * Оплата записи на занятие — чистые правила, без Prisma. Спека
 * `docs/superpowers/specs/2026-12-13-class-payment-design.md`.
 *
 * Главное решение слайса: **запись и оплата — два разных факта**. `ClassBooking` владеет
 * местом (ёмкость DI, лист ожидания EA, билет, отметка прихода FL), а оплата — свой штамп
 * у той же записи. Человек платит и не приходит, приходит и не платит, и ни одно из двух
 * не следует из другого.
 *
 * Способ называет покупатель, а **факт платежа подтверждает тот, кто его наблюдал**:
 * онлайн — служба оплаты (путь FU), наличные — человек у двери кнопкой, абонемент — само
 * списание посещения (DJ). Поэтому тут три вопроса, на которые обязан отвечать один и тот
 * же код у экрана и у действия: какие способы предложить, кто вправе принять наличные и
 * что показать о состоянии оплаты (прецедент `canTransition` в BF).
 */
import { linkUnit, offerUnit, sameUnit } from "@/lib/shop-orders/rules";
import type { BookingStatus, SlotView } from "@/lib/classes/rules";

export const CLASS_PAY_METHODS = ["CASH", "ONLINE", "PASS"] as const;
export type ClassPayMethodValue = (typeof CLASS_PAY_METHODS)[number];

export function isClassPayMethod(value: string): value is ClassPayMethodValue {
  return (CLASS_PAY_METHODS as readonly string[]).includes(value);
}

/** Ссылка приёма платежей предприятия (CP) — ровно те поля, что решают дело. */
export type PayLinkRow = {
  linkId: string;
  unit: string;
  coinSymbol: string | null;
  hiddenAt: Date | null;
} | null;

export type ClassPrice = { amount: number; currency: string } | null;

export type PayMethodsOffered = { cash: boolean; online: boolean; pass: boolean };

/**
 * Какие способы предложить при записи.
 *
 * Карта и криптовалюта видны **только при живой ссылке приёма платежей** и только когда
 * её единица сходится с валютой предложения: ссылка, выписанная в долларах, кроны не
 * принимает (правило FU). Нет ссылки — кнопки нет вовсе, а не погашена (правило BI).
 *
 * Наличные — всем и без предоплаты (решение 4 спеки): «только бывавшим» отрезает новую
 * студию, у которой бывавших нет, а «закрыть за N часов» — второй срок рядом со сроком
 * отмены EA, и он не нужен: место освобождает отмена, а неявку уже видно.
 *
 * Цены нет (договорная или «по запросу» — ER) — платить по позиции нечего, остаётся
 * абонемент: так же молчит кнопка «Купить» в FU.
 */
export function payMethodsFor(ctx: {
  price: ClassPrice;
  payLink: PayLinkRow;
  hasPass: boolean;
  /**
   * Принимает ли продавец оплату на входе (слайс IY, `ProductOffer.payAtEntry`). Не
   * названо — принимает: так жили все предложения до слайса.
   */
  cashAllowed?: boolean;
}): PayMethodsOffered {
  const priced = ctx.price !== null && ctx.price.amount > 0;
  const link = ctx.payLink;
  const unit = ctx.price ? offerUnit(ctx.price.currency) : null;
  const shopUnit = link && link.hiddenAt === null ? linkUnit(link) : null;
  const online = priced && Boolean(unit && shopUnit && sameUnit(unit, shopUnit));
  return { cash: priced && ctx.cashAllowed !== false, online, pass: ctx.hasPass };
}

/** Есть ли вообще что предложить. Ни одного способа — экран говорит это словами. */
export function anyPayMethod(m: PayMethodsOffered): boolean {
  return m.cash || m.online || m.pass;
}

export type BookingPayRow = {
  status: BookingStatus;
  payMethod: ClassPayMethodValue | null;
  paidAt: Date | null;
};

export type CashReason = "forbidden" | "not_cash" | "already_paid" | "booking_cancelled" | "slot_cancelled";

/**
 * Может ли этот человек отметить «принял наличные» (решение 5 спеки).
 *
 * Вправе носитель права `sales` **или назначенный инструктор занятия**: он стоит у двери и
 * уже отмечает приход (FL), а требовать для денег второго человека значит, что деньги не
 * примет никто. Дверь узкая по построению — только эта запись и только её сумма: свободной
 * кассы инструктор не получает.
 *
 * Времени не ограничиваем: деньги берут и заранее, и у двери, и после занятия. А вот
 * отменённую запись не отмечаем вовсе — платить за неё нечего (прецедент
 * `canMarkAttendance` в DI).
 */
export function cashAcceptAllowed(
  booking: BookingPayRow,
  slot: { status: SlotView["status"] },
  ctx: { canSell: boolean; managesSlot: boolean },
): { ok: true } | { ok: false; reason: CashReason } {
  if (!ctx.canSell && !ctx.managesSlot) return { ok: false, reason: "forbidden" };
  if (slot.status !== "SCHEDULED") return { ok: false, reason: "slot_cancelled" };
  if (booking.status === "CANCELLED") return { ok: false, reason: "booking_cancelled" };
  if (booking.paidAt) return { ok: false, reason: "already_paid" };
  // Абонемент деньгами не добирают, а онлайн-оплату подтверждает служба: кнопка наличных
  // у них была бы вторым автором одного факта (правило BI).
  if (booking.payMethod !== "CASH") return { ok: false, reason: "not_cash" };
  return { ok: true };
}

export type PaymentState =
  /** Способ не назван: место занято, денег никто не ждёт (бесплатное занятие или старая запись). */
  | "none"
  /** Наличные на входе: место закреплено, деньги у администратора. */
  | "awaiting_cash"
  /** Счёт заведён, служба ещё не сказала «оплачено». */
  | "awaiting_online"
  | "paid_cash"
  | "paid_online"
  /** Покрыто посещением абонемента (DJ) — денег тут не было вовсе. */
  | "pass";

/** Что показать о состоянии оплаты. Один ответ на карточку покупателя, билет и рабочий лист. */
export function paymentState(booking: BookingPayRow): PaymentState {
  if (booking.payMethod === "PASS") return "pass";
  if (booking.paidAt) return booking.payMethod === "ONLINE" ? "paid_online" : "paid_cash";
  if (booking.payMethod === "CASH") return "awaiting_cash";
  if (booking.payMethod === "ONLINE") return "awaiting_online";
  return "none";
}

/** Оплачена ли запись. Абонемент считается оплаченным: посещение списано (DJ). */
export function isPaid(booking: BookingPayRow): boolean {
  return booking.payMethod === "PASS" || booking.paidAt !== null;
}

/**
 * Сумма чека по записи.
 *
 * Цена лежит снимком на момент записи — продавец поменяет её завтра, а человек собрался
 * платить сегодняшнюю (приём снимка ставки кэшбэка в CK и суммы заказа в FU). Но если
 * витринная цена с тех пор **упала**, чек пишется по ней: платить больше нынешней цены
 * человек не должен, а касса выше витринной всё равно не пропустит (правило BC).
 */
export function chargeAmount(snapshot: number, listPrice: number): number {
  return Math.min(snapshot, listPrice);
}

export type TicketTone = "ok" | "wait" | "off";

/**
 * Цветной статус билета (слайс HP, ТЗ «путь клиента», пункт 2).
 *
 * Одно утверждение вместо двух: до слайса на билете стояли отдельно состояние записи
 * («Записано») и строка оплаты («Платите на входе: 25 EUR»), и человек читал о своём
 * билете дважды (правило CV «один факт — одно место»). Теперь это один бейдж: состояние
 * записи и оплата вместе, сумма внутри.
 *
 * Цвет выводится отсюда же — второго правила не заводим; слова у цвета стоят **всегда**,
 * потому что цвет без слов не читают ни дальтоник, ни экранный читатель.
 */
export function ticketBadge(
  booking: BookingPayRow & { cancelledBySeller?: boolean },
  slot: { status: SlotView["status"] },
): { tone: TicketTone; key: string } {
  if (booking.status === "CANCELLED") {
    return { tone: "off", key: booking.cancelledBySeller ? "cancelledBySeller" : "cancelled" };
  }
  if (slot.status === "CANCELLED") return { tone: "off", key: "cancelledBySeller" };
  if (booking.status === "ATTENDED") return { tone: "ok", key: "attended" };
  if (booking.status === "NO_SHOW") return { tone: "off", key: "noShow" };
  switch (paymentState(booking)) {
    case "paid_cash":
    case "paid_online":
      return { tone: "ok", key: "paid" };
    case "pass":
      return { tone: "ok", key: "pass" };
    case "awaiting_cash":
      return { tone: "wait", key: "cash" };
    case "awaiting_online":
      return { tone: "wait", key: "online" };
    default:
      // Способ не назван: место занято, денег никто не ждёт — билет действителен.
      return { tone: "ok", key: "active" };
  }
}
