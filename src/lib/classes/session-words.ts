import { sessionKind } from "@/lib/products/kinds";

/**
 * Слова записи у услуги и аренды (после слайса JF). Время приёма услуги живёт в том же
 * расписании, что и занятие (DI), поэтому кабинет записей и билет рисуются одной
 * разметкой — но «Билет на занятие» у записи к мастеру читается как ошибка. Ключи, где
 * слово «занятие» стоит прямо, имеют двойника в `classes.session.*`; остальные строки
 * («это занятие уже началось» в отказах) общие и уточнения не требуют.
 */
export const SESSION_WORD_KEYS = [
  "ticket.title",
  "ticket.state.cancelledBySeller",
  "ticket.badge.cancelledBySeller",
  "myBookings.past",
  "myBookings.reschedule",
  "myBookings.rescheduleHint",
  "myBookings.wasMoved",
  "mark.tooEarly",
  "shareName.on",
  "shareName.off",
] as const;

const SET = new Set<string>(SESSION_WORD_KEYS);

/** Ключ перевода в области `classes` с учётом вида позиции: у сеанса — его двойник. */
export function sessionWord(key: string, kind: string | null | undefined): string {
  return kind && sessionKind(kind) && SET.has(key) ? `session.${key}` : key;
}
