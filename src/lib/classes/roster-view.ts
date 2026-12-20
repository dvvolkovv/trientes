/**
 * Строки рабочего листа группы (слайс GZ) — чистая сборка, без Prisma.
 *
 * Сервер считает **всё**, включая права: браузеру отдаётся готовая строка, а не данные,
 * из которых он сам решал бы, что показать. Иначе у правила появился бы второй автор в
 * браузере, и он разошёлся бы с серверным (правило BI, урок BX о двух сборках витрины).
 */
import { contactState, visibleContacts, contactRequestAllowed, contactsShareable } from "@/lib/classes/contacts";
import { rosterIdentity } from "@/lib/classes/roster";
import { paymentState, type ClassPayMethodValue, type PaymentState } from "@/lib/classes/payment";
import { MANUAL_REMIND_GAP_MS } from "@/lib/classes/roster-actions";
import { praiseAllowed, praiseView, type PraiseView } from "@/lib/classes/praise";

export type RosterRow = {
  bookingId: string;
  userId: string;
  login: string;
  /** Имя — по согласию этой записи, иначе `@имя входа` (правило FL). */
  title: string;
  named: boolean;
  image: string | null;
  status: "BOOKED" | "ATTENDED" | "NO_SHOW" | "CANCELLED";
  cancelledBySeller: boolean;
  lateCancel: boolean;
  visits: number;
  /** Последнее посещение у этой студии, ISO. Null — человек у неё ещё не был. */
  lastVisitAt: string | null;
  pay: PaymentState;
  payAmount: string | null;
  byPass: boolean;
  note: string | null;
  /** Похвала за это занятие (слайс HQ). Null — отметки нет. */
  praise: PraiseView | null;
  /** Можно ли хвалить: только за посещённое занятие, иначе кнопки нет вовсе (BI). */
  canPraise: boolean;
  contacts: {
    state: "shared" | "asked" | "none";
    phone: string | null;
    email: string | null;
    /** Можно ли просить: уже открыты или просили сегодня — кнопки нет вовсе (BI). */
    canAsk: boolean;
    /** Нечего открывать: ни телефона, ни почты в профиле. */
    nothingToShare: boolean;
  };
  canMark: boolean;
  canCash: boolean;
  canWrite: boolean;
  /** Своё напоминание уже уходило сегодня (слайс GZ). */
  remindedToday: boolean;
};

type BookingInput = {
  id: string;
  status: "BOOKED" | "ATTENDED" | "NO_SHOW" | "CANCELLED";
  cancelledBySeller: boolean;
  lateCancel: boolean;
  nameSharedAt: Date | null;
  manualRemindedAt: Date | null;
  payMethod: ClassPayMethodValue | null;
  payAmount: unknown;
  payCurrency: string | null;
  paidAt: Date | null;
  praisedAt: Date | null;
  praiseNote: string | null;
  passVisit: { id: string }[];
  user: {
    id: string;
    username: string | null;
    name: string | null;
    firstName: string | null;
    lastName: string | null;
    image: string | null;
    email: string | null;
    phone: string | null;
  };
};

export function buildRosterRows(input: {
  bookings: readonly BookingInput[];
  extras: {
    visits: Map<string, number>;
    notes: Map<string, { body: string }>;
    contacts: Map<string, { sharedAt: Date | null; requestedAt: Date | null; revokedAt?: Date | null }>;
    lastVisit: Map<string, Date>;
  };
  can: (b: BookingInput) => { mark: boolean; cash: boolean; write: boolean };
  now?: Date;
}): RosterRow[] {
  const now = input.now ?? new Date();
  return input.bookings.map((b) => {
    const who = rosterIdentity(b);
    const share = input.extras.contacts.get(b.user.id) ?? null;
    const state = contactState(share);
    const seen = visibleContacts(state, b.user);
    const rights = input.can(b);
    const amount =
      b.payAmount === null || b.payAmount === undefined
        ? null
        : `${Number(b.payAmount)} ${b.payCurrency ?? ""}`.trim();
    return {
      bookingId: b.id,
      userId: b.user.id,
      login: b.user.username ?? "—",
      title: who.label,
      named: who.named,
      image: b.user.image ?? null,
      status: b.status,
      cancelledBySeller: b.cancelledBySeller,
      lateCancel: b.lateCancel,
      visits: input.extras.visits.get(b.user.id) ?? 0,
      lastVisitAt: input.extras.lastVisit.get(b.user.id)?.toISOString() ?? null,
      pay: paymentState(b as Parameters<typeof paymentState>[0]),
      payAmount: amount,
      byPass: b.passVisit.length > 0,
      note: input.extras.notes.get(b.user.id)?.body ?? null,
      praise: praiseView(b),
      canPraise: praiseAllowed(b),
      contacts: {
        state,
        phone: seen.phone,
        email: seen.email,
        canAsk: contactsShareable(b.user) && contactRequestAllowed(share, now).ok,
        nothingToShare: !contactsShareable(b.user),
      },
      canMark: rights.mark,
      canCash: rights.cash,
      canWrite: rights.write,
      remindedToday: Boolean(
        b.manualRemindedAt && now.getTime() - b.manualRemindedAt.getTime() < MANUAL_REMIND_GAP_MS,
      ),
    };
  });
}

/** Сколько человек в группе живы (отменённые местом не считаются). */
export function liveRows(rows: readonly RosterRow[]): RosterRow[] {
  return rows.filter((r) => r.status !== "CANCELLED");
}
