/**
 * Строка разговора «человек ↔ специалист» в том виде, в каком её рисует экран
 * (починка FZ-2, 13.12.2026).
 *
 * Строки приходят двумя путями — страницей при открытии и опросом за новыми
 * репликами, — и собираются **одной** функцией: вторая копия разошлась бы с
 * первой (урок BX о двух сборках одной витрины, приём `threadViewRows` в FI).
 */

import type { ProThreadMessage } from "@/lib/specialists/threads";

export type ProViewRow = {
  id: string;
  side: ProThreadMessage["side"];
  body: string;
  deleted: boolean;
  /** Строки уезжают в браузер, поэтому время — строкой ISO, а не `Date`. */
  createdAt: string;
  mine: boolean;
  orderId: string | null;
  orderEvent: string | null;
  orderNumber: number | null;
  slot: { name: string; startsAt: string; timezone: string } | null;
  attachments: ProThreadMessage["attachments"];
  geo: ProThreadMessage["geo"];
  /** Домашнее задание этого сообщения (слайс HS): текст, ссылка, фото и отметка. */
  homework: ProThreadMessage["homework"];
};

export function proViewRows(messages: ProThreadMessage[]): ProViewRow[] {
  return messages.map((m) => ({
    id: m.id,
    side: m.side,
    body: m.body,
    deleted: m.deleted,
    createdAt: m.createdAt.toISOString(),
    mine: m.mine,
    orderId: m.orderId,
    orderEvent: m.orderEvent,
    orderNumber: m.orderNumber,
    slot: m.slot
      ? { name: m.slot.name, startsAt: m.slot.startsAt.toISOString(), timezone: m.slot.timezone }
      : null,
    attachments: m.attachments,
    geo: m.geo,
    homework: m.homework,
  }));
}
