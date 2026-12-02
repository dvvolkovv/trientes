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
import type { FetchLike } from "@/lib/trientes-dex";

/** Пауза между запросами к службе: 27 в минуту при её пределе 30. */
export const DEX_VOLUME_PACE_MS = 2_200;

/** Сколько запросов ряда допустимо за один прогон. Сверх — обход обрезан. */
export const DEX_VOLUME_MAX_READS = 160;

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
};

export type DexCoinVolume = {
  pairs: DexCoinPair[];
  /** Сумма по парам, в монете карточки. */
  coinVolume: number;
  /** Пар спрошено, пар с сделками, пар сорвалось, пар не спрошено по бюджету. */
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
  windows: Map<string, DexPairWindow | null>;
  reads: number;
};

export function newDexVolumeCache(): DexVolumeCache {
  return { pairs: null, windows: new Map(), reads: 0 };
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

/** Окно одной пары. Сорвалось — `null`, и это не ноль. */
async function readPairWindow(
  pair: DexPair,
  fetchImpl: FetchLike,
  origin: string,
  now: Date,
  windowMs: number,
): Promise<DexPairWindow | null> {
  try {
    const res = await fetchImpl(`${origin}${DEX_CANDLES_API}/${pair.key}/1h`, {
      signal: AbortSignal.timeout(DEX_VOLUME_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const parsed = parseDexCandles(await res.json(), { pair, interval: "1h" });
    return parsed ? windowVolumes(parsed.candles, now, windowMs) : null;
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
      if (cache.reads >= maxReads) {
        skipped++;
        continue;
      }
      if (cache.reads > 0) await sleep(paceMs);
      cache.reads++;
      window = await readPairWindow(pair, fetchImpl, args.origin, now, windowMs);
      cache.windows.set(pair.key, window);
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
