/**
 * Занятость специалиста одной выборкой: внутренняя задача предприятия (слайс DD)
 * и живой заказ услуги (слайс DE).
 *
 * Два источника, одно место сбора: все четыре поверхности карточки (своя,
 * публичная, карта, каталог) обязаны считать занятость одинаково — вторая копия
 * правила разошлась бы с первой (болезнь списка локалей, уборка AU).
 */

import { readInternallyBusy } from "@/lib/specialists/internal-busy";
import { readOrderBusy } from "@/lib/orders/stats";

export type BusyFlags = { internal: boolean; order: boolean };

export async function readBusyFlags(
  userIds: readonly string[],
): Promise<Map<string, BusyFlags>> {
  const [internal, order] = await Promise.all([
    readInternallyBusy(userIds),
    readOrderBusy(userIds),
  ]);
  const out = new Map<string, BusyFlags>();
  for (const id of new Set(userIds)) {
    out.set(id, { internal: internal.has(id), order: order.has(id) });
  }
  return out;
}

export function busyOf(map: Map<string, BusyFlags>, userId: string): BusyFlags {
  return map.get(userId) ?? { internal: false, order: false };
}
