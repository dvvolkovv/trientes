import { describe, expect, it } from "vitest";
import {
  coinPairsOf,
  coinVolumeOf,
  dexVolumeUsd,
  newDexVolumeCache,
  readCoinDexVolume,
} from "../src/lib/coin-card-dex-volume";
import type { DexPair } from "../src/lib/dex-candles";
import type { FetchLike } from "../src/lib/trientes-dex";

const NOW = new Date("2026-12-02T20:00:00.000Z");

/** Живой список службы 2 декабря, сокращённый до пар, где есть TAL. */
const PAIRS: DexPair[] = [
  { key: "TAL-USDT", base: "TAL", quote: "USDT", via: null },
  { key: "TAL-USDC", base: "TAL", quote: "USDC", via: null },
  { key: "TAL-DOT", base: "TAL", quote: "DOT", via: "USDT" },
  { key: "TRI-TAL", base: "TRI", quote: "TAL", via: "USDT" },
  { key: "ZEC-TAL", base: "ZEC", quote: "TAL", via: "USDT" },
  { key: "BTC-USDT", base: "BTC", quote: "USDT", via: null },
];

describe("coinPairsOf", () => {
  it("берёт пары, где монета стоит хоть какой стороной", () => {
    const mine = coinPairsOf(PAIRS, "TAL");
    expect(mine.map((p) => `${p.key}:${p.side}`)).toEqual([
      "TAL-USDT:base",
      "TAL-USDC:base",
      "TAL-DOT:base",
      "TRI-TAL:quote",
      "ZEC-TAL:quote",
    ]);
  });

  it("чужие пары не берутся, регистр не мешает", () => {
    expect(coinPairsOf(PAIRS, "btc").map((p) => p.key)).toEqual(["BTC-USDT"]);
    expect(coinPairsOf(PAIRS, "XRP")).toEqual([]);
  });

  // Пара монеты с самой собой невозможна, но если служба её однажды отдаст —
  // считать её дважды нельзя: объём удвоился бы из ничего.
  it("пара монеты с самой собой отбрасывается", () => {
    expect(coinPairsOf([{ key: "TAL-TAL", base: "TAL", quote: "TAL", via: null }], "TAL")).toEqual([]);
  });
});

describe("coinVolumeOf", () => {
  it("базой — объём как есть, котировкой — объём в котировке", () => {
    const window = { base: 500, quote: 0.05 };
    expect(coinVolumeOf(window, "base")).toBe(500);
    expect(coinVolumeOf(window, "quote")).toBe(0.05);
  });
});

describe("dexVolumeUsd", () => {
  it("считает доллар по одной цене — цене нашего обмена", () => {
    expect(dexVolumeUsd(0.055, 11_716.38)).toBeCloseTo(644.4, 1);
  });

  // Монета без стейбловой пары остаётся с объёмом в монете: доллар через второе
  // наше же число не считаем (запрет с слайса AB).
  it("цены нет — доллара нет, а не ноль", () => {
    expect(dexVolumeUsd(0.055, null)).toBeNull();
    expect(dexVolumeUsd(0.055, 0)).toBeNull();
    expect(dexVolumeUsd(0.055, Number.NaN)).toBeNull();
  });
});

/** Служба-заглушка: список пар и ряд по ключу. */
function serviceOf(series: Record<string, number[]>, opts: { listFails?: boolean } = {}): {
  fetchImpl: FetchLike;
  calls: string[];
} {
  const calls: string[] = [];
  const candle = (volume: number, i: number) => ({
    time: Math.floor(NOW.getTime() / 1000) - (i + 1) * 3600,
    open: 10,
    high: 10,
    low: 10,
    close: 10,
    volume,
  });
  const fetchImpl: FetchLike = async (url) => {
    const path = String(url);
    calls.push(path);
    if (path.endsWith("/candles")) {
      if (opts.listFails) return new Response("nope", { status: 503 });
      const pairs = PAIRS.map((p) => ({ key: p.key, base: p.base, quote: p.quote, via: p.via ?? undefined }));
      return new Response(JSON.stringify({ pairs }), { status: 200 });
    }
    const key = /\/candles\/([A-Z0-9-]+)\/1h$/.exec(path)?.[1] ?? "";
    const volumes = series[key];
    if (!volumes) return new Response("no series", { status: 404 });
    const [base, quote] = key.split("-");
    return new Response(
      JSON.stringify({
        source: "trientes",
        symbol: `${base}/${quote}`,
        interval: "1h",
        candles: volumes.map((v, i) => candle(v, volumes.length - 1 - i)).reverse(),
      }),
      { status: 200 },
    );
  };
  return { fetchImpl, calls };
}

const ALL_TAL = { "TAL-USDT": [0], "TAL-USDC": [0], "TAL-DOT": [0.002], "TRI-TAL": [5], "ZEC-TAL": [1] };

describe("readCoinDexVolume", () => {
  it("складывает объём по всем парам монеты в самой монете", async () => {
    const { fetchImpl, calls } = serviceOf(ALL_TAL);
    const got = await readCoinDexVolume({
      symbol: "TAL",
      cache: newDexVolumeCache(),
      fetchImpl,
      origin: "https://trientes.org",
      now: NOW,
      paceMs: 0,
    });
    // Базой: 0.002. Котировкой: 5 × 10 + 1 × 10.
    expect(got.coinVolume).toBeCloseTo(60.002, 10);
    expect(got.asked).toBe(5);
    expect(got.traded).toBe(3);
    expect(got.complete).toBe(true);
    // Пары без сделок остаются в разбивке: без них не видно, велика ли доля.
    expect(got.pairs).toHaveLength(5);
    // Список спрошен один раз, пара — по одному разу.
    expect(calls.filter((c) => c.endsWith("/candles"))).toHaveLength(1);
    expect(calls).toHaveLength(6);
  });

  it("пара читается один раз на прогон, даже если нужна двум карточкам", async () => {
    const { fetchImpl, calls } = serviceOf({ ...ALL_TAL, "BTC-USDT": [1] });
    const cache = newDexVolumeCache();
    const args = { cache, fetchImpl, origin: "https://trientes.org", now: NOW, paceMs: 0 };
    await readCoinDexVolume({ symbol: "TAL", ...args });
    const before = calls.length;
    await readCoinDexVolume({ symbol: "TAL", ...args });
    expect(calls.length).toBe(before);
  });

  it("список пар не прочитан — объёма нет вовсе, и это не ноль", async () => {
    const { fetchImpl } = serviceOf(ALL_TAL, { listFails: true });
    const got = await readCoinDexVolume({
      symbol: "TAL",
      cache: newDexVolumeCache(),
      fetchImpl,
      origin: "https://trientes.org",
      now: NOW,
      paceMs: 0,
    });
    expect(got).toMatchObject({ coinVolume: 0, asked: 0, complete: false, pairs: [] });
  });

  it("сорвавшаяся пара делает обход неполным", async () => {
    const series = { ...ALL_TAL };
    delete (series as Record<string, number[]>)["TRI-TAL"];
    const { fetchImpl } = serviceOf(series);
    const got = await readCoinDexVolume({
      symbol: "TAL",
      cache: newDexVolumeCache(),
      fetchImpl,
      origin: "https://trientes.org",
      now: NOW,
      paceMs: 0,
    });
    expect(got.failed).toBe(1);
    expect(got.complete).toBe(false);
  });

  it("бюджет прогона кончился — остаток пар назван числом, а не забыт", async () => {
    const { fetchImpl } = serviceOf(ALL_TAL);
    const got = await readCoinDexVolume({
      symbol: "TAL",
      cache: newDexVolumeCache(),
      fetchImpl,
      origin: "https://trientes.org",
      now: NOW,
      paceMs: 0,
      maxReads: 2,
    });
    expect(got.skipped).toBe(3);
    expect(got.complete).toBe(false);
  });

  it("монеты нет на обмене — полным обходом это не считается", async () => {
    const { fetchImpl } = serviceOf(ALL_TAL);
    const got = await readCoinDexVolume({
      symbol: "XRP",
      cache: newDexVolumeCache(),
      fetchImpl,
      origin: "https://trientes.org",
      now: NOW,
      paceMs: 0,
    });
    expect(got).toMatchObject({ coinVolume: 0, asked: 0, complete: false });
  });

  // Пауза между запросами — требование чужой стороны: зона `swap_candles` на
  // rpc2 пропускает 30 запросов в минуту, и параллельный обход ловит 429.
  it("пары спрашиваются по одной, с паузой между запросами", async () => {
    const { fetchImpl, calls } = serviceOf(ALL_TAL);
    const t0 = Date.now();
    await readCoinDexVolume({
      symbol: "TAL",
      cache: newDexVolumeCache(),
      fetchImpl,
      origin: "https://trientes.org",
      now: NOW,
      paceMs: 20,
    });
    // Пять пар — четыре паузы; список спрашивается без паузы перед ним.
    expect(Date.now() - t0).toBeGreaterThanOrEqual(80);
    expect(calls).toHaveLength(6);
  });
});

/**
 * Карта окон между прогонами. Ровно она позволила ходить раз в две минуты
 * вместо раза в час: читается только то, чей срок вышел.
 */
describe("карта окон между прогонами", () => {
  it("годное окно из карты не спрашивается у службы, и штамп строки — прежний", async () => {
    const { fetchImpl, calls } = serviceOf(ALL_TAL);
    const readAt = NOW.getTime() - 60_000;
    // Молчащая пара прочитана минуту назад: её срок — полчаса.
    const cache = newDexVolumeCache({
      "TAL-USDT": { base: 0, quote: 0, lastTradeAt: null, readAt },
    });
    const res = await readCoinDexVolume({
      symbol: "TAL",
      cache,
      fetchImpl,
      origin: "https://x",
      now: NOW,
      paceMs: 0,
    });
    expect(calls.some((c) => c.includes("TAL-USDT/1h"))).toBe(false);
    expect(res.complete).toBe(true);
    // Штамп строки — время того чтения, а не прогона: иначе блок обещал бы
    // свежесть, которой у этой пары нет.
    expect(res.pairs.find((p) => p.key === "TAL-USDT")?.readAt).toBe(readAt);
  });

  it("торговавшая пара перечитывается через две минуты, молчащая ждёт полчаса", async () => {
    const { fetchImpl, calls } = serviceOf(ALL_TAL);
    const fiveMinAgo = NOW.getTime() - 5 * 60_000;
    const cache = newDexVolumeCache({
      "TRI-TAL": { base: 5, quote: 0.5, lastTradeAt: fiveMinAgo, readAt: fiveMinAgo },
      "TAL-USDT": { base: 0, quote: 0, lastTradeAt: null, readAt: fiveMinAgo },
    });
    await readCoinDexVolume({
      symbol: "TAL",
      cache,
      fetchImpl,
      origin: "https://x",
      now: NOW,
      paceMs: 0,
    });
    const asked = calls.filter((c) => c.includes("/1h"));
    expect(asked.some((c) => c.includes("TRI-TAL"))).toBe(true);
    expect(asked.some((c) => c.includes("TAL-USDT"))).toBe(false);
  });

  it("прочитанное ложится в карту, сорвавшееся — нет", async () => {
    // У `TAL-USDC` ряда нет: служба отвечает 404. Такую пару в карту класть
    // нельзя — иначе её сбой застыл бы в ней на полчаса.
    const series = { ...ALL_TAL } as Record<string, number[]>;
    delete series["TAL-USDC"];
    const { fetchImpl } = serviceOf(series);
    const cache = newDexVolumeCache();
    await readCoinDexVolume({
      symbol: "TAL",
      cache,
      fetchImpl,
      origin: "https://x",
      now: NOW,
      paceMs: 0,
    });
    expect(Object.keys(cache.store).sort()).toEqual(["TAL-DOT", "TAL-USDT", "TRI-TAL", "ZEC-TAL"]);
    expect(cache.store["TAL-USDC"]).toBeUndefined();
    // Активность снята из того же ответа: у `TRI-TAL` сделки были, у `TAL-USDT` нет.
    expect(cache.store["TRI-TAL"].lastTradeAt).not.toBeNull();
    expect(cache.store["TAL-USDT"].lastTradeAt).toBeNull();
  });
});
