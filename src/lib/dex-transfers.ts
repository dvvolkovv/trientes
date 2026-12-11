/**
 * Переносы монеты между сетями на нашем обмене: TAL сети Taler ↔ TAL на Trientes.
 *
 * Обмен одной и той же монеты между её сетями — это расчёт заявки, а не сделка
 * в паре: в свечах (`/exchange-api/candles`) его нет вовсе, и объём карточки
 * слайса CX, посчитанный по парам, его не видел. Для человека же это обмен: он
 * отдал TAL и получил TAL, служба списала одну сторону и зачислила другую.
 * Решение владельца 11.12.2026 — такие переносы входят в «Объём 24 ч» карточки
 * TAL в долларах, наравне с обменом; других монет это не касается.
 *
 * **Доллар приходит готовым.** `usd` считает служба по своей цене на блоке
 * расчёта — той же, что у свечей. Своим курсом не пересчитываем: у числа один
 * автор (то же правило, что в слайсе AB запретило второй пересчёт объёма).
 *
 * **Окно — ровно 24 последних полных часа**, а не сутки от текущего мгновения,
 * как у свечей: ряд переносов разрежен (строка есть только у часа, в котором
 * переносы были), и идущий час в нём ещё дописывается. Поэтому час, который
 * идёт, в окно не входит, а ряд, не дотянувший до начала текущего часа
 * (`asOf.time` раньше него), считается неполным — и тогда переносов нет вовсе,
 * а не «ноль переносов».
 *
 * **Строка окна без цены (`usd: null`) отменяет весь вклад**, а не свою часть:
 * сумма, в которой пропущено слагаемое, выглядит как полная (правило BK о
 * молчаливом обрезании). Объём пар при этом остаётся — он свой факт.
 */

import type { FetchLike } from "@/lib/trientes-dex";

export const DEX_TRANSFERS_API = "/exchange-api/transfers";

/** Срок запроса: служба своя и отвечает за доли секунды (как у свечей). */
export const DEX_TRANSFERS_TIMEOUT_MS = 8_000;

/**
 * Тикеры, у которых переносы между сетями есть и входят в объём.
 *
 * Реестр в коде, а не признак в базе: это свойство самой монеты (у неё две
 * сети и мост между ними), а не настройка, которую кто-то правит. Монета, не
 * названная здесь, `/transfers` не спрашивает вовсе — у остальных карточек
 * объём остаётся ровно тем, чем был.
 */
export const CROSS_TRANSFER_TICKERS = new Set(["TAL"]);

export function hasCrossTransfers(symbol: string): boolean {
  return CROSS_TRANSFER_TICKERS.has(symbol.trim().toUpperCase());
}

/** Строка ряда: час, число переносов, сумма в монете и её доллар. */
export type DexTransferRow = {
  /** Начало часа, секунды Unix. */
  t: number;
  count: number;
  /** Сумма переносов часа в монете. */
  amount: number;
  /** Доллар суммы по цене службы; `null` — цены не было хоть у одного переноса. */
  usd: number | null;
};

export type DexTransfers = {
  ticker: string;
  /** Последний блок, по который ряд полон, в мс эпохи; `null` — служба не сказала. */
  asOfTime: number | null;
  rows: DexTransferRow[];
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const finite = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

/**
 * Разбор ответа службы. Строго: кривой ряд — повод отказаться от него целиком,
 * а не сложить то, что разобралось (то же правило, что у свечей в
 * `parseDexCandles`). Отказ безобиден — объём остаётся без переносов.
 *
 * Отсутствующий `usd` читается как `null`: спека называет его `null` при
 * невычисленной цене, и обе записи означают одно — цены у этого часа нет.
 */
export function parseDexTransfers(raw: unknown, expect: { ticker: string }): DexTransfers | null {
  if (!isObject(raw) || raw.source !== "trientes") return null;
  const ticker = expect.ticker.trim().toUpperCase();
  if (raw.ticker !== ticker) return null;
  if (raw.interval !== "1h") return null;
  if (!Array.isArray(raw.rows)) return null;

  const rows: DexTransferRow[] = [];
  for (const row of raw.rows) {
    if (!isObject(row)) return null;
    const t = finite(row.t);
    const count = finite(row.count);
    const amount = finite(row.amount);
    if (t == null || count == null || amount == null) return null;
    if (!Number.isInteger(t) || t <= 0) return null;
    if (!Number.isInteger(count) || count < 1) return null;
    if (amount < 0) return null;
    const usd = row.usd === null || row.usd === undefined ? null : finite(row.usd);
    // Поле есть, но числом не является — смена формы, а не «цены нет».
    if (usd === null && row.usd !== null && row.usd !== undefined) return null;
    if (usd != null && usd < 0) return null;
    const prev = rows[rows.length - 1];
    if (prev && t <= prev.t) return null; // ряд обязан идти по возрастанию
    rows.push({ t, count, amount, usd });
  }

  const asOfTime = isObject(raw.asOf) ? finite(raw.asOf.time) : null;
  return { ticker, asOfTime, rows };
}

/** Окно 24 последних полных часов, в секундах: `[from, to)`. */
export function fullHoursWindow(now: Date): { fromSec: number; toSec: number } {
  const hourMs = 60 * 60 * 1000;
  const toMs = Math.floor(now.getTime() / hourMs) * hourMs; // начало текущего часа
  return { fromSec: Math.floor((toMs - 24 * hourMs) / 1000), toSec: Math.floor(toMs / 1000) };
}

export type DexTransferWindow = {
  /** Сумма переносов окна в монете карточки. */
  coin: number;
  /** Их доллар — сумма готовых чисел службы. */
  usd: number;
  count: number;
};

/**
 * Вклад переносов за окно. `null` — вклада нет и подсказки быть не должно:
 * либо ряд не дотянул до начала текущего часа, либо у часа окна нет цены.
 * Нулевой вклад (`coin: 0`) — другое: переносов в окне не было, и это
 * проверенное утверждение.
 */
export function transfersInWindow(data: DexTransfers, now: Date): DexTransferWindow | null {
  const { fromSec, toSec } = fullHoursWindow(now);
  // Ряд полон по `asOf.time`; он раньше начала текущего часа — последний полный
  // час в нём ещё не учтён, и сумма окна была бы заниженной.
  if (data.asOfTime == null || data.asOfTime < toSec * 1000) return null;
  let coin = 0;
  let usd = 0;
  let count = 0;
  for (const row of data.rows) {
    if (row.t < fromSec || row.t >= toSec) continue;
    if (row.usd == null) return null;
    coin += row.amount;
    usd += row.usd;
    count += row.count;
  }
  return { coin, usd, count };
}

/**
 * Переносы монеты за окно у службы заявок. Любой отказ — `null`: объём тогда
 * показывается без переносов, как до слайса, и без подсказки.
 */
export async function readCoinTransfers(args: {
  symbol: string;
  fetchImpl?: FetchLike;
  origin: string;
  now?: Date;
}): Promise<DexTransferWindow | null> {
  const fetchImpl = args.fetchImpl ?? fetch;
  const now = args.now ?? new Date();
  const ticker = args.symbol.trim().toUpperCase();
  try {
    const res = await fetchImpl(`${args.origin}${DEX_TRANSFERS_API}/${ticker}/1h`, {
      signal: AbortSignal.timeout(DEX_TRANSFERS_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const parsed = parseDexTransfers(await res.json(), { ticker });
    if (!parsed) return null;
    return transfersInWindow(parsed, now);
  } catch {
    return null;
  }
}
