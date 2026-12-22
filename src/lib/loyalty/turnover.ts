/**
 * Оборот клиента в сети (слайс IE).
 *
 * Считается по **чекам платформы** (слайс CK) и только в валюте программы: суммы разных
 * валют не складываются (CK, CL, EI), а пересчёт по нашему курсу обещал бы число,
 * которого никто не наблюдал (BC, AV). Чеки в других валютах не пропадают молча — экран
 * называет их числом (правило BK).
 *
 * Отменённый чек в оборот не идёт (правило CL). Ни одного чека в валюте программы —
 * оборот `null`, то есть «не измерено», а не ноль (правило BD).
 */
import { prisma } from "@/lib/prisma";
import type { LoyaltyProgramSettings } from "@/lib/loyalty/program";

export type ClientTurnover = {
  /** Сумма чеков в валюте программы или `null`, если их нет вовсе. */
  amount: number | null;
  /** Сколько чеков учтено. */
  receipts: number;
  /** Сколько чеков того же покупателя осталось за бортом: другая валюта. */
  otherCurrencyReceipts: number;
};

export function turnoverSince(program: LoyaltyProgramSettings, now: Date): Date {
  return new Date(now.getTime() - program.turnoverDays * 86_400_000);
}

export async function readClientTurnover(
  userId: string,
  program: LoyaltyProgramSettings,
  now: Date = new Date(),
): Promise<ClientTurnover> {
  const since = turnoverSince(program, now);
  const rows = await prisma.sale.groupBy({
    by: ["currency"],
    where: { buyerUserId: userId, status: "COMPLETED", createdAt: { gte: since } },
    _sum: { total: true },
    _count: { _all: true },
  });
  let amount: number | null = null;
  let receipts = 0;
  let other = 0;
  for (const row of rows) {
    if (row.currency === program.currency) {
      amount = Number(row._sum.total ?? 0);
      receipts = row._count._all;
    } else {
      other += row._count._all;
    }
  }
  return { amount, receipts, otherCurrencyReceipts: other };
}
