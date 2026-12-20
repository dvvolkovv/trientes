/**
 * Охранник закрытого месяца (слайс HO, спека раздел 3 «что именно закрытие запрещает»).
 *
 * Правило HJ «проводки — производная, а не таблица» остаётся: мы не замораживаем числа,
 * мы **запрещаем менять факты**, из которых они считаются. Таких путей ровно три, и все
 * проверены по коду, а не предположены:
 *
 * - отмена чека (`cancelSaleCore`) — сторно идёт **датой чека**, то есть правит месяц
 *   продажи; эту же дверь зовут касса (CK) и решение спора (HN);
 * - запись крипто-операции (`recordCryptoOp`) — дату называет человек, прямой путь
 *   задним числом;
 * - удаление строки книги (`deleteCryptoOp`) — строку можно убрать из любого месяца.
 *
 * Движение склада и сам чек пишутся **сейчас**, поэтому в закрытый месяц не попадают, а
 * себестоимость партии лежит в строке чека снимком (HI) — прошлые чеки её правкой не
 * меняются. Четвёртого пути нет.
 *
 * Охранник стоит **в самих дверях записи**, а не на экране: серверное действие
 * вызывается прямым запросом (дыра BA).
 */
import { prisma } from "@/lib/prisma";
import { reportTimezone } from "@/lib/reports/read";
import { monthKey } from "@/lib/accounting/period";

/** Закрытые и не открытые обратно месяцы предприятия. */
export async function readClosedMonths(companyId: string): Promise<string[]> {
  const rows = await prisma.accountingPeriodClose.findMany({
    where: { companyId, reopenedAt: null },
    select: { month: true },
    orderBy: { month: "desc" },
  });
  return rows.map((r) => r.month);
}

/**
 * Закрыт ли месяц, в который попадает это мгновение. `null` — открыт; строка — ключ
 * закрытого месяца, его называют человеку словами.
 */
export async function closedMonthAt(companyId: string, at: Date): Promise<string | null> {
  const closed = await readClosedMonths(companyId);
  if (closed.length === 0) return null;
  const { tz } = await reportTimezone(companyId);
  const month = monthKey(at, tz);
  return closed.includes(month) ? month : null;
}
