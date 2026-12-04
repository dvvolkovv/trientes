/**
 * Объём монеты на нашем обмене: по всем её парам, а не по одной.
 *
 * Слайс AE читал суточный объём одной пары — той, по которой у карточки цена
 * (у Taler это `TAL/USDT`). Живое чтение 2 декабря показало, чего это стоит:
 * у `TAL/USDT` за сутки сделок ноль, а сделки были в `TAL/DOT` и в `TRI/TAL`,
 * и карточка говорила «объёма нет» при живых сделках.
 *
 * Поэтому пара выбирается не ценой, а участием монеты: стоит она в паре базой —
 * объём службы уже в ней, стоит котировкой (`TRI/TAL`) — объём считается в
 * котировке. Доллар при этом считается по **одной** цене, цене нашего обмена:
 * у `TAL/DOT` доллар через цену DOT шёл бы вторым нашим же числом, а это
 * запрещено с слайса AB.
 *
 * Частота ограничена чужой стороной: зона nginx `swap_candles` на rpc2 — 30
 * запросов в минуту. Обход идёт по одному с паузой, бюджет назван вслух, и
 * обрезанный обход объём не перезаписывает: заниженная сумма хуже вчерашней
 * верной.
 *
 * Поэтому же обход **не читает всё подряд**: окно пары живёт в карте
 * `dex-pair-activity.ts` со своим сроком — активная пара две минуты, молчащая
 * полчаса. Обычный прогон тратит десяток запросов вместо ста трёх, и благодаря
 * этому ходит раз в две минуты, а не раз в час.
 */

import {
  DEX_CANDLES_API,
  DEX_VOLUME_WINDOW_MS,
  parseDexCandles,
  parseDexPairs,
  windowVolumes,
  type DexPair,
  type DexPairWindow,
} from "@/lib/dex-candles";
import {
  isWindowFresh,
  lastTradeAtOf,
  type DexWindowEntry,
  type DexWindowStore,
} from "@/lib/dex-pair-activity";
import type { FetchLike } from "@/lib/trientes-dex";

/**
 * Пауза между запросами к службе: 20 в минуту при её пределе 30.
 *
 * Прежние 2,2 с (27 в минуту) оставляли живым людям на `/exchange` три запроса
 * в минуту из тридцати, и всё время обхода их графики упирались в 429. Теперь
 * прогон берёт две трети зоны, а не девять десятых, — и ходит он чаще, потому
 * что молчащие пары спрашиваются редко (`dex-pair-activity.ts`).
 */
export const DEX_VOLUME_PACE_MS = 3_000;

/**
 * Сколько запросов ряда допустимо за один прогон. Сверх — обход обрезан.
 *
 * При прогоне раз в две минуты это потолок, а не норма: обычный прогон читает
 * десяток активных пар, остальные берёт из кэша. Потолок сторожит случай, когда
 * активных пар станет много: обход обрежется и скажет это числом.
 */
export const DEX_VOLUME_MAX_READS = 24;

/** Срок одного запроса: служба своя и отвечает за доли секунды. */
export const DEX_VOLUME_TIMEOUT_MS = 8_000;

/** Где в паре стоит монета карточки. От этого зависит, какой объём её. */
export type DexCoinSide = "base" | "quote";

/** Пара монеты на обмене с её объёмом за окно. */
export type DexCoinPair = {
  /** Ключ службы: `TAL-USDT`. */
  key: string;
  /** Пара словами, в той ориентации, в которой её держит обмен: `TRI/TAL`. */
  pair: string;
  side: DexCoinSide;
  /** Вторая монета пары. */
  counter: string;
  /** Пара идёт через хаб (`USDT`) — или своей книгой (`null`). */
  via: string | null;
  /** Объём за окно **в монете карточки**; ноль — сделок не было. */
  coinVolume: number;
  /**
   * Когда это окно прочитано, мс эпохи. Штамп строки разбивки — он, а не время
   * прогона: молчащая пара взята из кэша, и выдавать её за свежее чтение нельзя.
   */
  readAt: number;
};

export type DexCoinVolume = {
  pairs: DexCoinPair[];
  /** Сумма по парам, в монете карточки. */
  coinVolume: number;
  /** Пар разобрано (чтением или из карты), с сделками, сбоев, пропусков. */
  asked: number;
  traded: number;
  failed: number;
  skipped: number;
  /** Обход полон: список прочитан, ни одна пара не сорвалась и не пропущена. */
  complete: boolean;
};

/**
 * Пары монеты в списке службы. Монета бывает и базой, и котировкой; пара, где
 * она стоит с обеих сторон, невозможна — такую отбрасываем, а не считаем дважды.
 */
export function coinPairsOf(pairs: readonly DexPair[], symbol: string): (DexPair & { side: DexCoinSide })[] {
  const coin = symbol.trim().toUpperCase();
  const out: (DexPair & { side: DexCoinSide })[] = [];
  for (const p of pairs) {
    if (p.base === coin && p.quote === coin) continue;
    if (p.base === coin) out.push({ ...p, side: "base" });
    else if (p.quote === coin) out.push({ ...p, side: "quote" });
  }
  return out;
}

/** Объём пары в монете карточки: базой — он и есть, котировкой — объём в котировке. */
export function coinVolumeOf(window: DexPairWindow, side: DexCoinSide): number {
  return side === "base" ? window.base : window.quote;
}

/**
 * Доллар совокупного объёма. Цена — одна, прочитанная тем же прогоном у того же
 * обмена; её нет (у монеты нет стейбловой пары) — доллара нет, остаётся объём
 * в монете.
 */
export function dexVolumeUsd(coinVolume: number, priceUsd: number | null | undefined): number | null {
  if (priceUsd == null || !Number.isFinite(priceUsd) || priceUsd <= 0) return null;
  return coinVolume * priceUsd;
}

/**
 * Кэш прогона: список пар и объёмы по ключу пары. `TAL/BTC` нужна и карточке
 * Taler, и карточке Bitcoin — спрашиваем её один раз.
 */
export type DexVolumeCache = {
  pairs: DexPair[] | null;
  /** Прочитанное окно пары; `null` — пара сорвалась (ряда нет или служба молчит). */
  windows: Map<string, DexWindowEntry | null>;
  reads: number;
  /**
   * Карта окон, переживающая прогон: молчащая пара читается раз в полчаса, и
   * между прогонами её окно берётся отсюда. Пустая карта — обычное начало, а не
   * сбой: первый прогон прочитает всё, что уложится в бюджет.
   */
  store: DexWindowStore;
  /** Ключи, прочитанные **у службы** в этом прогоне: их и надо сохранить. */
  touched: Set<string>;
};

export function newDexVolumeCache(store: DexWindowStore = {}): DexVolumeCache {
  return { pairs: null, windows: new Map(), reads: 0, store, touched: new Set() };
}

const sleep = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

/** Список пар службы. Читается один раз на прогон. */
async function readPairList(
  cache: DexVolumeCache,
  fetchImpl: FetchLike,
  origin: string,
): Promise<DexPair[] | null> {
  if (cache.pairs) return cache.pairs;
  try {
    const res = await fetchImpl(`${origin}${DEX_CANDLES_API}`, {
      signal: AbortSignal.timeout(DEX_VOLUME_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const pairs = parseDexPairs(await res.json());
    if (pairs.length === 0) return null; // пустой список — смена формы, а не «пар нет»
    cache.pairs = pairs;
    return pairs;
  } catch {
    return null;
  }
}

/** Окно одной пары вместе с её активностью. Сорвалось — `null`, и это не ноль. */
async function readPairWindow(
  pair: DexPair,
  fetchImpl: FetchLike,
  origin: string,
  now: Date,
  windowMs: number,
): Promise<DexWindowEntry | null> {
  try {
    const res = await fetchImpl(`${origin}${DEX_CANDLES_API}/${pair.key}/1h`, {
      signal: AbortSignal.timeout(DEX_VOLUME_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const parsed = parseDexCandles(await res.json(), { pair, interval: "1h" });
    if (!parsed) return null;
    const window = windowVolumes(parsed.candles, now, windowMs);
    if (!window) return null;
    // Активность берётся из того же ответа: ряд уходит на двадцать пять суток,
    // и второго запроса ради признака «торговала ли пара» не нужно.
    return {
      base: window.base,
      quote: window.quote,
      lastTradeAt: lastTradeAtOf(parsed.candles),
      readAt: now.getTime(),
    };
  } catch {
    return null;
  }
}

/**
 * Объём монеты на обмене по всем её парам.
 *
 * Пары читаются по одной с паузой: предел чужой стороны — 30 запросов в
 * минуту, и параллельный обход ловит 429 (проверено живым прогоном). Бюджет
 * прогона кончился — остаток пар не спрашиваем и говорим это числом, а не
 * молчим.
 */
export async function readCoinDexVolume(args: {
  symbol: string;
  cache: DexVolumeCache;
  fetchImpl?: FetchLike;
  origin: string;
  now?: Date;
  windowMs?: number;
  paceMs?: number;
  maxReads?: number;
}): Promise<DexCoinVolume> {
  const fetchImpl = args.fetchImpl ?? fetch;
  const now = args.now ?? new Date();
  const windowMs = args.windowMs ?? DEX_VOLUME_WINDOW_MS;
  const paceMs = args.paceMs ?? DEX_VOLUME_PACE_MS;
  const maxReads = args.maxReads ?? DEX_VOLUME_MAX_READS;
  const { cache } = args;

  const empty: DexCoinVolume = {
    pairs: [],
    coinVolume: 0,
    asked: 0,
    traded: 0,
    failed: 0,
    skipped: 0,
    complete: false,
  };

  const list = await readPairList(cache, fetchImpl, args.origin);
  if (!list) return empty;

  const mine = coinPairsOf(list, args.symbol);
  const out: DexCoinPair[] = [];
  let failed = 0;
  let skipped = 0;

  for (const pair of mine) {
    let window = cache.windows.get(pair.key);
    if (window === undefined) {
      // Карта прошлых прогонов: годное окно спрашивать незачем. Срок у неё свой
      // у каждой пары — по её активности, а не один на всех.
      const kept = cache.store[pair.key];
      if (kept && isWindowFresh(kept, now.getTime())) {
        window = kept;
        cache.windows.set(pair.key, window);
      } else {
        if (cache.reads >= maxReads) {
          skipped++;
          continue;
        }
        if (cache.reads > 0) await sleep(paceMs);
        cache.reads++;
        window = await readPairWindow(pair, fetchImpl, args.origin, now, windowMs);
        cache.windows.set(pair.key, window);
        // Сорвавшееся чтение в карту не кладём: прежняя запись честнее пустоты,
        // а её срок сам позовёт прочитать снова.
        if (window) {
          cache.store[pair.key] = window;
          cache.touched.add(pair.key);
        }
      }
    }
    if (!window) {
      failed++;
      continue;
    }
    out.push({
      key: pair.key,
      pair: `${pair.base}/${pair.quote}`,
      side: pair.side,
      counter: pair.side === "base" ? pair.quote : pair.base,
      via: pair.via,
      coinVolume: coinVolumeOf(window, pair.side),
      readAt: window.readAt,
    });
  }

  const coinVolume = out.reduce((s, p) => s + p.coinVolume, 0);
  return {
    pairs: out,
    coinVolume,
    asked: out.length + failed,
    traded: out.filter((p) => p.coinVolume > 0).length,
    failed,
    skipped,
    complete: mine.length > 0 && failed === 0 && skipped === 0,
  };
}
