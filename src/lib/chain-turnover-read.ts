/**
 * Суточный оборот в сети для карточки: сумма кусков за последние 24 часа.
 *
 * Окно наблюдения называется честно. Узел помнит события около ста минут, и в
 * первый день после запуска прогона суток у нас ещё нет — показать такое число
 * как «за 24 часа» значило бы занизить оборот молча (правило BK). Поэтому
 * рядом с числом стоит, с какого часа мы слушаем, пока не набрались сутки.
 */
import { prisma } from "@/lib/prisma";

export type ChainTurnoverView = {
  /** Сколько монеты сменило владельца за окно. */
  coin: number;
  transfers: number;
  /** Начало окна: либо сутки назад, либо момент, с которого мы слушаем. */
  from: Date;
  to: Date;
  /** Полные ли сутки в окне. */
  full: boolean;
  /** Блоки, которых мы не увидели: честный счёт потерь. */
  missed: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;

export async function readChainTurnover24h(chainKey: string): Promise<ChainTurnoverView | null> {
  const since = new Date(Date.now() - DAY_MS);
  const slices = await prisma.chainTurnoverSlice.findMany({
    where: { chainKey, at: { gte: since } },
    select: { coinVolume: true, transfers: true, missed: true, at: true },
    orderBy: { at: "asc" },
  });
  if (slices.length === 0) return null;

  let coin = 0;
  let transfers = 0;
  let missed = 0;
  for (const s of slices) {
    coin += Number(s.coinVolume.toString());
    transfers += s.transfers;
    missed += s.missed;
  }
  const first = slices[0].at;
  const last = slices[slices.length - 1].at;
  // Полными сутки считаем, когда первый кусок окна старше 23,5 часов: прогон
  // ходит не секунда в секунду, и требовать ровно 24 часа значило бы никогда
  // не признать окно полным.
  const full = Date.now() - first.getTime() >= DAY_MS - 30 * 60 * 1000;
  return { coin, transfers, from: full ? since : first, to: last, full, missed };
}
