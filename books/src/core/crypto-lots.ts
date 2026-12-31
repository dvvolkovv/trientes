import { Dec, roundTo, sum } from "./money.js";

// Партии монет (шаг 6 архитектуры, слайс KK) — чистые правила, без базы.
//
// Партии не хранятся: они выводятся из проводок по криптокошелькам организации (приём
// журнала сайта HJ — «производная от фактов, а не таблица»). Пул — монета целиком по
// организации, а не кошелёк: перевод между своими кошельками внутри одной проводки
// партий не трогает, расходом считается только то, что ушло наружу (комиссия сети).
//
// Каждая проводка по монете даёт сальдо количества и оценки по её кошелькам:
//   + количество — поступление, партия с ценой этой оценки;
//   − количество — выбытие, себестоимость из партий методом организации, выручка — оценка;
//   0 — перевод между своими кошельками или переоценка без движения: партий не меняет.
// Сторно вместе с исходной проводкой из расчёта уходит целиком.
//
// Реализованный результат, ещё не проведённый, — это разница между себестоимостью
// оставшихся партий и книжной оценкой кошельков (плюс уже проведённые поправки).

export type CostMethod = "FIFO" | "AVERAGE";

export type CoinMove = {
  entryId: string;
  number: number;
  date: string;
  /** Сальдо количества монеты по кошелькам в этой проводке: дебет плюсом. */
  qty: Dec;
  /** Сальдо оценки в валюте учёта по тем же строкам. */
  base: Dec;
};

export type Lot = { entryId: string; date: string; number: number; qty: Dec; cost: Dec };
export type Disposal = { entryId: string; date: string; number: number; qty: Dec; proceeds: Dec; cost: Dec; result: Dec; short: Dec };

export type CoinBook = {
  lots: Lot[];
  disposals: Disposal[];
  held: Dec;
  lotCost: Dec;
  /** Продано сверх купленного по записям — вводного остатка не хватает. */
  short: Dec;
};

const ZERO = new Dec(0);

/** Доля стоимости партии: последняя часть забирает остаток целиком, без хвоста округления. */
function portion(cost: Dec, qty: Dec, take: Dec, dp: number): Dec {
  if (take.gte(qty)) return cost;
  return roundTo(cost.times(take).div(qty), dp);
}

/** Партии и выбытия монеты по движениям, уже упорядоченным по дате и номеру проводки. */
export function runLots(moves: readonly CoinMove[], method: CostMethod, dp: number): CoinBook {
  const lots: Lot[] = [];
  const disposals: Disposal[] = [];
  let short = ZERO;
  for (const m of moves) {
    if (m.qty.isZero()) continue;
    if (m.qty.gt(0)) {
      const cost = m.base.gt(0) ? m.base : ZERO;
      if (method === "AVERAGE" && lots.length) {
        const pool = lots[0];
        lots[0] = { entryId: pool.entryId, date: pool.date, number: pool.number, qty: pool.qty.plus(m.qty), cost: pool.cost.plus(cost) };
      } else {
        lots.push({ entryId: m.entryId, date: m.date, number: m.number, qty: m.qty, cost });
      }
      continue;
    }
    let left = m.qty.neg();
    let cost = ZERO;
    while (left.gt(0) && lots.length) {
      const lot = lots[0];
      const take = Dec.min(left, lot.qty);
      const c = portion(lot.cost, lot.qty, take, dp);
      cost = cost.plus(c);
      left = left.minus(take);
      if (take.gte(lot.qty)) lots.shift();
      else lots[0] = { ...lot, qty: lot.qty.minus(take), cost: lot.cost.minus(c) };
    }
    short = short.plus(left);
    const proceeds = m.base.neg();
    disposals.push({ entryId: m.entryId, date: m.date, number: m.number, qty: m.qty.neg(), proceeds, cost, result: proceeds.minus(cost), short: left });
  }
  return { lots, disposals, held: sum(lots.map((l) => l.qty)), lotCost: sum(lots.map((l) => l.cost)), short };
}

export type RawLine = {
  entryId: string;
  number: number;
  date: string;
  side: "D" | "C";
  amount: Dec;
  baseAmount: Dec;
  /** Дата сторно этой проводки, если оно есть. */
  reversedOn: string | null;
  /** Это само сторно. */
  isReversal: boolean;
};

/**
 * Строки кошельков одной монеты → движения по проводкам на дату `to`. Пара «проводка и её
 * сторно» уходит, если сторно не позже даты; сторно позже даты ещё не случилось.
 */
export function movesOf(lines: readonly RawLine[], to: string): CoinMove[] {
  const by = new Map<string, CoinMove>();
  for (const l of lines) {
    if (l.date > to) continue;
    if (l.isReversal) continue;
    if (l.reversedOn && l.reversedOn <= to) continue;
    const sign = l.side === "D" ? 1 : -1;
    const m = by.get(l.entryId) ?? { entryId: l.entryId, number: l.number, date: l.date, qty: ZERO, base: ZERO };
    m.qty = m.qty.plus(l.amount.times(sign));
    m.base = m.base.plus(l.baseAmount.times(sign));
    by.set(l.entryId, m);
  }
  return [...by.values()].sort((a, b) => (a.date === b.date ? a.number - b.number : a.date < b.date ? -1 : 1));
}

/** Сальдо оценки строк (дебет плюсом) — книжная стоимость как она есть в журнале. */
export function bookOf(lines: readonly Pick<RawLine, "date" | "side" | "baseAmount">[], to: string): Dec {
  return sum(lines.filter((l) => l.date <= to).map((l) => (l.side === "D" ? l.baseAmount : l.baseAmount.neg())));
}

/** Сколько провести: себестоимость партий против книги кошельков и уже проведённых поправок. */
export function toPost(lotCost: Dec, walletBook: Dec, adjustments: Dec): Dec {
  return lotCost.minus(walletBook).minus(adjustments);
}

/** Нереализованная разница: рыночная оценка остатка против себестоимости партий. */
export function unrealized(held: Dec, lotCost: Dec, rate: Dec | null, dp: number): { market: Dec; diff: Dec } | null {
  if (!rate || held.isZero()) return null;
  const market = roundTo(held.times(rate), dp);
  return { market, diff: market.minus(lotCost) };
}
