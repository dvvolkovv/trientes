/**
 * Числа заказов, которые нужны **карточке специалиста**: занятость на карте и
 * рейтинг (слайс DE).
 *
 * Отдельный модуль, а не часть `orders/read.ts`, по одной причине: карточку
 * собирает `specialists/read.ts`, а чтение заказа берёт у неё имя для глаза —
 * в одном файле это дало бы круговой импорт. Здесь нет ничего, кроме Prisma и
 * чистых правил.
 */

import { prisma } from "@/lib/prisma";
import { ACTIVE_STATUSES, WORKING_STATUSES } from "@/lib/orders/rules";

/**
 * Кто из специалистов занят живым заказом (ТЗ: видимость зависит от «свободен /
 * занят»). Отдельным запросом, а не связью в выборке карточек: заказы есть у
 * горстки людей, а карточек в кадре десятки (тот же разбор, что в DD).
 *
 * Вызов (`REQUESTED`) занятым не делает: человек ещё не согласился.
 */
export async function readOrderBusy(userIds: readonly string[]): Promise<Set<string>> {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (ids.length === 0) return new Set();
  const rows = await prisma.serviceOrder.findMany({
    where: { specialistUserId: { in: ids }, status: { in: [...WORKING_STATUSES] } },
    select: { specialistUserId: true },
  });
  return new Set(rows.map((r) => r.specialistUserId));
}

export type SpecialistRating = { average: number; votes: number; done: number };

/**
 * Рейтинг и число выполненных заказов (ТЗ § «Карточка специалиста»). Считается по
 * заказам, а не хранится числом: у значения один автор, и вторая копия разошлась
 * бы с первой в день отмены (правило BI).
 *
 * Спорный заказ в число выполненных не идёт, но его оценка **идёт в среднюю**:
 * это мнение заказчика, и спрятать его значило бы переписать его слова.
 */
export async function readSpecialistRatings(
  userIds: readonly string[],
): Promise<Map<string, SpecialistRating>> {
  const ids = [...new Set(userIds)].filter(Boolean);
  const out = new Map<string, SpecialistRating>();
  if (ids.length === 0) return out;
  const rows = await prisma.serviceOrder.findMany({
    where: { specialistUserId: { in: ids }, OR: [{ score: { not: null } }, { status: "DONE" }] },
    select: { specialistUserId: true, score: true, status: true },
  });
  const acc = new Map<string, { sum: number; votes: number; done: number }>();
  for (const row of rows) {
    const cur = acc.get(row.specialistUserId) ?? { sum: 0, votes: 0, done: 0 };
    if (row.score !== null) {
      cur.sum += row.score;
      cur.votes += 1;
    }
    if (row.status === "DONE") cur.done += 1;
    acc.set(row.specialistUserId, cur);
  }
  for (const [userId, cur] of acc) {
    out.set(userId, {
      // Одна десятая доля: вторая цифра у дюжины голосов означала бы точность,
      // которой нет (решение AX о средней оценке монеты).
      average: cur.votes > 0 ? Math.round((cur.sum / cur.votes) * 10) / 10 : 0,
      votes: cur.votes,
      done: cur.done,
    });
  }
  return out;
}

/**
 * Живой заказ этой пары. Второго вызова тому же мастеру не заводим: иначе
 * разговор заполняется карточками двух заказов, и человек не разберёт, какой шаг
 * к какому относится. Кнопка в карточке поэтому ведёт в уже идущий заказ.
 */
export async function activeOrderIdForPair(
  specialistUserId: string,
  customerUserId: string,
): Promise<string | null> {
  const row = await prisma.serviceOrder.findFirst({
    where: { specialistUserId, customerUserId, status: { in: [...ACTIVE_STATUSES] } },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  return row?.id ?? null;
}

export async function pairHasActiveOrder(
  specialistUserId: string,
  customerUserId: string,
): Promise<boolean> {
  return (await activeOrderIdForPair(specialistUserId, customerUserId)) !== null;
}
