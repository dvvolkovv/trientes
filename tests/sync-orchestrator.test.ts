import { describe, expect, it, vi } from "vitest";
import { syncPrices, syncGlobal, syncExchangeRates, syncExchanges, syncAdminAddedPrices, syncCardedCoinPrices, staleCardedIds, syncFearGreed, syncMarkets, syncCoinPaprikaExchanges, syncCoinMetadata } from "@/lib/sync/orchestrator";
import { CgHttpError } from "@/lib/coingecko-http";
import { CpHttpError } from "@/lib/coinpaprika-http";
import { KEYS } from "@/lib/sync/keys";
import type { MarketRow, GlobalSnap, Exchange } from "@/lib/coingecko";
import type { FearGreed } from "@/lib/fear-greed";
import type { CoinPaprikaExchange, CoinPaprikaExchangeDetail } from "@/lib/coinpaprika";

function makeFakes() {
  const redisStore = new Map<string, string>();
  const fakeRedis = {
    set: vi.fn(async (k: string, v: string, _mode: string, _ttl: number) => {
      redisStore.set(k, v);
      return "OK";
    }),
    get: vi.fn(async (k: string) => redisStore.get(k) ?? null),
  };
  const upsertedCoins: Array<{ id: string; rank: number }> = [];
  const createdSnapshots: Array<{ coinId: string; priceUsd: number }> = [];
  const fakePrisma = {
    coin: {
      upsert: vi.fn(async ({ where, update, create }: any) => {
        upsertedCoins.push({ id: where.id, rank: create.rank });
        return { id: where.id, ...create, ...update };
      }),
    },
    coinSnapshot: {
      create: vi.fn(async ({ data }: any) => {
        createdSnapshots.push({ coinId: data.coinId, priceUsd: data.priceUsd });
        return { id: "s1", ...data };
      }),
    },
    globalStats: {
      upsert: vi.fn(async ({ create }: any) => create),
    },
  };
  return { redisStore, fakeRedis, fakePrisma, upsertedCoins, createdSnapshots };
}

const row: MarketRow = {
  id: "bitcoin",
  symbol: "BTC",
  name: "Bitcoin",
  logoUrl: "https://example.com/btc.png",
  rank: 1,
  priceUsd: 76684,
  marketCapUsd: 1.5e12,
  volume24hUsd: 2.9e10,
  circulatingSupply: 2e7,
  totalSupply: 2e7,
  maxSupply: 2.1e7,
  pctChange1h: 0.02,
  pctChange24h: -0.46,
  pctChange7d: -4.71,
  sparkline7d: [1, 2, 3],
};

describe("syncPrices", () => {
  it("writes list snapshot to Redis", async () => {
    const { redisStore, fakeRedis, fakePrisma } = makeFakes();
    await syncPrices({
      fetchTop100L1: async () => [row],
      redis: fakeRedis as never,
      prisma: fakePrisma as never,
    });
    const stored = redisStore.get(KEYS.topList);
    expect(stored).toBeDefined();
    expect(JSON.parse(stored!)).toHaveLength(1);
    expect(JSON.parse(stored!)[0].id).toBe("bitcoin");
  });

  it("upserts Coin and creates CoinSnapshot per row", async () => {
    const { fakeRedis, fakePrisma, upsertedCoins, createdSnapshots } = makeFakes();
    await syncPrices({
      fetchTop100L1: async () => [row, { ...row, id: "ethereum", symbol: "ETH", rank: 2, priceUsd: 2108 }],
      redis: fakeRedis as never,
      prisma: fakePrisma as never,
    });
    expect(upsertedCoins).toEqual([
      { id: "bitcoin", rank: 1 },
      { id: "ethereum", rank: 2 },
    ]);
    expect(createdSnapshots.map((s) => s.coinId)).toEqual(["bitcoin", "ethereum"]);
  });

  it("returns the count", async () => {
    const { fakeRedis, fakePrisma } = makeFakes();
    const result = await syncPrices({
      fetchTop100L1: async () => [row, { ...row, id: "ethereum" }],
      redis: fakeRedis as never,
      prisma: fakePrisma as never,
    });
    expect(result).toEqual({ count: 2 });
  });

  it("propagates fetch errors", async () => {
    const { fakeRedis, fakePrisma } = makeFakes();
    await expect(
      syncPrices({
        fetchTop100L1: async () => { throw new Error("network"); },
        redis: fakeRedis as never,
        prisma: fakePrisma as never,
      }),
    ).rejects.toThrow("network");
  });

  // Пустой ответ — сорванное чтение, а не пустой рынок: в категории layer-1
  // всегда около сотни монет. Записанный пустым снимок читался бы как годный и
  // оставил бы главную без списка на все пятнадцать минут его жизни, поэтому
  // прогон падает вслух, а прежний снимок остаётся на месте.
  it("refuses to overwrite the list snapshot with an empty answer", async () => {
    const { redisStore, fakeRedis, fakePrisma } = makeFakes();
    redisStore.set(KEYS.topList, JSON.stringify([row]));
    await expect(
      syncPrices({
        fetchTop100L1: async () => [],
        redis: fakeRedis as never,
        prisma: fakePrisma as never,
      }),
    ).rejects.toThrow(/no rows/i);
    expect(JSON.parse(redisStore.get(KEYS.topList)!)).toHaveLength(1);
    expect(fakePrisma.coinSnapshot.create).not.toHaveBeenCalled();
  });
});

describe("syncGlobal", () => {
  const snap: GlobalSnap = {
    totalMarketCapUsd: 2.5e12,
    total24hVolumeUsd: 1.2e11,
    btcDominancePct: 52.3,
    ethDominancePct: 16.7,
    activeCryptos: 12345,
    markets: 789,
  };

  it("writes Redis + upserts GlobalStats", async () => {
    const { redisStore, fakeRedis, fakePrisma } = makeFakes();
    await syncGlobal({
      fetchGlobalSnap: async () => snap,
      redis: fakeRedis as never,
      prisma: fakePrisma as never,
    });
    expect(JSON.parse(redisStore.get(KEYS.globalStats)!)).toMatchObject({
      btcDominancePct: 52.3,
    });
    expect(fakePrisma.globalStats.upsert).toHaveBeenCalled();
  });

  it("keeps the previous volume when CoinGecko reports zero", async () => {
    const { redisStore, fakeRedis, fakePrisma } = makeFakes();
    (fakePrisma as any).globalStats.findUnique = vi.fn(async () => ({
      total24hVolumeUsd: "9.1e10",
    }));
    await syncGlobal({
      fetchGlobalSnap: async () => ({ ...snap, total24hVolumeUsd: 0 }),
      redis: fakeRedis as never,
      prisma: fakePrisma as never,
    });
    expect(JSON.parse(redisStore.get(KEYS.globalStats)!).total24hVolumeUsd).toBe(9.1e10);
  });

  it("writes zero only when there is no previous value either", async () => {
    const { redisStore, fakeRedis, fakePrisma } = makeFakes();
    (fakePrisma as any).globalStats.findUnique = vi.fn(async () => null);
    await syncGlobal({
      fetchGlobalSnap: async () => ({ ...snap, total24hVolumeUsd: 0 }),
      redis: fakeRedis as never,
      prisma: fakePrisma as never,
    });
    expect(JSON.parse(redisStore.get(KEYS.globalStats)!).total24hVolumeUsd).toBe(0);
  });

  it("does not consult the previous row when the fetch is healthy", async () => {
    const { fakeRedis, fakePrisma } = makeFakes();
    const findUnique = vi.fn(async () => ({ total24hVolumeUsd: "1" }));
    (fakePrisma as any).globalStats.findUnique = findUnique;
    await syncGlobal({
      fetchGlobalSnap: async () => snap,
      redis: fakeRedis as never,
      prisma: fakePrisma as never,
    });
    expect(findUnique).not.toHaveBeenCalled();
  });
});

describe("syncFearGreed", () => {
  const fg: FearGreed = { value: 40, classification: "Fear", updatedAt: 1700000000 };

  it("writes the index JSON to Redis and returns its value", async () => {
    const { redisStore, fakeRedis } = makeFakes();
    const result = await syncFearGreed({
      fetchFearGreed: async () => fg,
      redis: fakeRedis as never,
    });
    expect(result).toEqual({ value: 40 });
    expect(JSON.parse(redisStore.get(KEYS.fearGreed)!)).toEqual(fg);
  });

  it("propagates fetch errors", async () => {
    const { fakeRedis } = makeFakes();
    await expect(
      syncFearGreed({
        fetchFearGreed: async () => { throw new Error("network"); },
        redis: fakeRedis as never,
      }),
    ).rejects.toThrow("network");
  });
});

describe("syncMarkets", () => {
  const sweep = (quotes: unknown[], asked?: string[]) =>
    ({ quotes, asked: asked ?? (quotes as Array<{ symbol: string }>).map((q) => q.symbol) }) as never;

  it("writes the quotes to Redis and returns the count", async () => {
    const { redisStore, fakeRedis } = makeFakes();
    const quotes = [
      { symbol: "^dji", name: "Dow Jones", group: "index", unit: "pts", date: "2026-05-22", time: "23:00:00", open: 1, high: 2, low: 1, last: 2, changePct: 100 },
      { symbol: "xauusd", name: "gold", group: "metal", unit: "usd", date: "2026-05-22", time: "22:00:00", open: 4544, high: 4546, low: 4492, last: 4508, changePct: -0.79 },
    ];
    const result = await syncMarkets({
      fetchMarkets: async () => sweep(quotes),
      redis: fakeRedis as never,
    });
    expect(result).toEqual({ count: 2 });
    expect(JSON.parse(redisStore.get(KEYS.markets)!)).toHaveLength(2);
  });

  it("carries a transiently missing instrument over from the previous snapshot", async () => {
    const { redisStore, fakeRedis } = makeFakes();
    const prev = [
      { symbol: "DJI", name: "Dow Jones", group: "index", unit: "pts", source: "fred", last: 1 },
      { symbol: "XPD", name: "palladium", group: "metal", unit: "usd", source: "metal", last: 1025 },
    ];
    redisStore.set(KEYS.markets, JSON.stringify(prev));
    const result = await syncMarkets({
      // источник потерял XPD в этом прогоне
      fetchMarkets: async () => sweep([{ symbol: "DJI", name: "Dow Jones", group: "index", unit: "pts", source: "fred", last: 2 }]),
      redis: fakeRedis as never,
    });
    expect(result).toEqual({ count: 1 });
    const stored = JSON.parse(redisStore.get(KEYS.markets)!);
    expect(stored.map((q: { symbol: string }) => q.symbol)).toEqual(["DJI", "XPD"]);
    expect(stored[0].last).toBe(2);
    expect(stored[1].last).toBe(1025);
  });

  it("карточка, которой в реестре больше нет, из снимка выбрасывается", async () => {
    // Слияние переносит прежние карточки, а не только обновляет их, поэтому
    // снятый с табло инструмент (или переехавший на другой источник под новым
    // ключом) остался бы в снимке навсегда — на табло было бы две карточки
    // одного металла, старая из них вечно ветхая.
    const { redisStore, fakeRedis } = makeFakes();
    redisStore.set(
      KEYS.markets,
      JSON.stringify([
        { symbol: "GC=F", name: "gold", group: "metal", unit: "usd", source: "metal", last: 3783 },
        { symbol: "DJI", name: "Dow Jones", group: "index", unit: "pts", source: "fred", last: 1 },
      ]),
    );
    await syncMarkets({
      fetchMarkets: async () => sweep([{ symbol: "XAU", name: "gold", group: "metal", unit: "usd", source: "metal", last: 3539 }]),
      redis: fakeRedis as never,
    });
    const stored = JSON.parse(redisStore.get(KEYS.markets)!);
    expect(stored.map((q: { symbol: string }) => q.symbol).sort()).toEqual(["DJI", "XAU"]);
  });

  it("карточка, снятая у прежнего источника инструмента, не переносится", async () => {
    // Nasdaq Composite переехал 18 декабря 2026 с api.nasdaq.com на FRED.
    // Перенеси такую карточку — и на табло висит число, снятое у службы,
    // которой у нас больше нет, под её же подписью, а ночной отчёт мерит
    // возраст несуществующего источника.
    const { redisStore, fakeRedis } = makeFakes();
    redisStore.set(
      KEYS.markets,
      JSON.stringify([
        { symbol: "IXIC", name: "Nasdaq Composite", group: "index", unit: "pts", source: "nasdaq", last: 22617 },
        { symbol: "XAU", name: "gold", group: "metal", unit: "usd", source: "metal", last: 3783 },
      ]),
    );
    await syncMarkets({
      fetchMarkets: async () => sweep([], ["IXIC"]),
      redis: fakeRedis as never,
    });
    const stored = JSON.parse(redisStore.get(KEYS.markets)!);
    expect(stored.map((q: { symbol: string }) => q.symbol)).toEqual(["XAU"]);
  });

  it("ignores an unreadable previous snapshot", async () => {
    const { redisStore, fakeRedis } = makeFakes();
    redisStore.set(KEYS.markets, "not json");
    const fresh = [{ symbol: ".DJI", name: "Dow Jones", group: "index", unit: "pts", last: 2 }];
    const result = await syncMarkets({ fetchMarkets: async () => sweep(fresh), redis: fakeRedis as never });
    expect(result).toEqual({ count: 1 });
    expect(JSON.parse(redisStore.get(KEYS.markets)!)).toHaveLength(1);
  });

  it("спрашивает о том, о чём дольше всех не спрашивали: очередь — из карты спросов", async () => {
    const { redisStore, fakeRedis } = makeFakes();
    redisStore.set(
      KEYS.marketsAsked,
      JSON.stringify({ "DJI": "2026-11-18T11:00:00.000Z", "XPD": "2026-11-18T09:00:00.000Z" }),
    );
    let asked: string[] = [];
    await syncMarkets({
      fetchMarkets: async (order) => {
        asked = (order ?? []).map((i) => i.symbol);
        return sweep([{ symbol: "XPD", name: "palladium", group: "metal", unit: "usd", source: "metal", last: 1 }], asked);
      },
      redis: fakeRedis as never,
    });
    // Ни разу не спрошенные впереди всех, за ними — палладий (09:00) и только
    // потом индекс (11:00): под ограничителем частоты проходит начало обхода.
    expect(asked.slice(-2)).toEqual(["XPD", "DJI"]);
    expect(asked).toHaveLength(9);
  });

  it("спрос записывается, даже когда ни одна котировка не прошла", async () => {
    // Иначе очередь не двигается: получивший 429 остаётся самым ветхим и в
    // следующем прогоне снова стоит первым — живое голодание платины.
    const { redisStore, fakeRedis } = makeFakes();
    redisStore.set(KEYS.markets, JSON.stringify([{ symbol: "DJI", source: "fred", last: 1 }]));
    const result = await syncMarkets({
      fetchMarkets: async () => sweep([], ["XPT", "XPD", "DJI"]),
      redis: fakeRedis as never,
      now: () => new Date("2026-11-18T18:00:00.000Z"),
    });
    expect(result).toEqual({ count: 0 });
    // Значения прошлого снимка не тронуты: пустой ответ — отказ службы, а не
    // «рынков нет». Добавился только наш штамп (у карточки прежней формы его
    // не было) — срок жизни снимка при этом продлён.
    expect(JSON.parse(redisStore.get(KEYS.markets)!)).toEqual([
      { symbol: "DJI", source: "fred", last: 1, gotAt: "2026-11-18T18:00:00.000Z" },
    ]);
    expect(JSON.parse(redisStore.get(KEYS.marketsAsked)!)).toEqual({
      "XPT": "2026-11-18T18:00:00.000Z",
      "XPD": "2026-11-18T18:00:00.000Z",
      "DJI": "2026-11-18T18:00:00.000Z",
    });
  });

  it("карта спросов помнит то, о чём в этом прогоне не спрашивали", async () => {
    const { redisStore, fakeRedis } = makeFakes();
    redisStore.set(KEYS.marketsAsked, JSON.stringify({ "XAU": "2026-11-18T09:00:00.000Z" }));
    await syncMarkets({
      fetchMarkets: async () => sweep([], ["XPT"]),
      redis: fakeRedis as never,
      now: () => new Date("2026-11-18T18:00:00.000Z"),
    });
    expect(JSON.parse(redisStore.get(KEYS.marketsAsked)!)).toEqual({
      "XAU": "2026-11-18T09:00:00.000Z",
      "XPT": "2026-11-18T18:00:00.000Z",
    });
  });

  it("keeps the previous snapshot when the source returns nothing", async () => {
    const { redisStore, fakeRedis } = makeFakes();
    redisStore.set(KEYS.markets, JSON.stringify([{ symbol: ".DJI" }]));
    const result = await syncMarkets({
      fetchMarkets: async () => sweep([]),
      redis: fakeRedis as never,
    });
    expect(result).toEqual({ count: 0 });
    expect(JSON.parse(redisStore.get(KEYS.markets)!)).toHaveLength(1);
  });

  it("ставит свой штамп каждой прошедшей котировке", async () => {
    // Штамп рынка (`date`/`time`) принадлежит рынку: у закрытого индекса он
    // стоит на закрытии, и по нему не отличить замолчавший источник от
    // выходного дня. Поэтому у карточки есть ещё и наш штамп — когда она у
    // нас появилась.
    const { redisStore, fakeRedis } = makeFakes();
    const result = await syncMarkets({
      fetchMarkets: async () => sweep([{ symbol: "XAU", name: "gold", group: "metal", unit: "usd", source: "metal", last: 3783 }]),
      redis: fakeRedis as never,
      now: () => new Date("2026-11-20T15:00:00.000Z"),
    });
    expect(result).toEqual({ count: 1 });
    expect(JSON.parse(redisStore.get(KEYS.markets)!)[0].gotAt).toBe("2026-11-20T15:00:00.000Z");
  });

  it("перенесённая котировка сохраняет свой прежний штамп", async () => {
    const { redisStore, fakeRedis } = makeFakes();
    redisStore.set(
      KEYS.markets,
      JSON.stringify([
        { symbol: "DJI", source: "fred", last: 1, gotAt: "2026-11-20T10:00:00.000Z" },
        { symbol: "XPD", source: "metal", last: 1025, gotAt: "2026-11-20T06:00:00.000Z" },
      ]),
    );
    await syncMarkets({
      fetchMarkets: async () => sweep([{ symbol: "DJI", name: "Dow Jones", group: "index", unit: "pts", source: "fred", last: 2 }]),
      redis: fakeRedis as never,
      now: () => new Date("2026-11-20T15:00:00.000Z"),
    });
    const stored = JSON.parse(redisStore.get(KEYS.markets)!);
    expect(stored[0].gotAt).toBe("2026-11-20T15:00:00.000Z");
    // Палладий в этом прогоне не прошёл — его возраст не обнуляется.
    expect(stored[1].gotAt).toBe("2026-11-20T06:00:00.000Z");
  });

  it("пустой ответ продлевает срок жизни прежнего снимка", async () => {
    // Снимок живёт сутки, а источник отказывал нам сутками напролёт (живой
    // случай CNBC 17 ноября): ключ истекал, и табло гасло вовсе. Ветхая
    // котировка со своим штампом честнее пустого табло.
    const { redisStore, fakeRedis } = makeFakes();
    redisStore.set(KEYS.markets, JSON.stringify([{ symbol: "DJI", source: "fred", last: 1, gotAt: "2026-11-20T06:00:00.000Z" }]));
    await syncMarkets({
      fetchMarkets: async () => sweep([], ["DJI"]),
      redis: fakeRedis as never,
      now: () => new Date("2026-11-20T15:00:00.000Z"),
    });
    const writes = fakeRedis.set.mock.calls.filter((c: unknown[]) => c[0] === KEYS.markets);
    expect(writes).toHaveLength(1);
    // Значения не тронуты: продлён только срок жизни.
    expect(JSON.parse(redisStore.get(KEYS.markets)!)).toEqual([
      { symbol: "DJI", source: "fred", last: 1, gotAt: "2026-11-20T06:00:00.000Z" },
    ]);
  });

  it("пустой ответ ставит штамп карточке прежней формы: иначе возраст не начнёт считаться", async () => {
    const { redisStore, fakeRedis } = makeFakes();
    redisStore.set(KEYS.markets, JSON.stringify([{ symbol: "DJI", source: "fred", last: 1 }]));
    await syncMarkets({
      fetchMarkets: async () => sweep([], ["DJI"]),
      redis: fakeRedis as never,
      now: () => new Date("2026-11-20T15:00:00.000Z"),
    });
    expect(JSON.parse(redisStore.get(KEYS.markets)!)[0].gotAt).toBe("2026-11-20T15:00:00.000Z");
  });

  it("пустой ответ без прежнего снимка не пишет пустого табло", async () => {
    const { fakeRedis } = makeFakes();
    await syncMarkets({ fetchMarkets: async () => sweep([], ["DJI"]), redis: fakeRedis as never });
    const writes = fakeRedis.set.mock.calls.filter((c: unknown[]) => c[0] === KEYS.markets);
    expect(writes).toHaveLength(0);
  });
});

describe("syncExchangeRates", () => {
  it("writes rates JSON to Redis under exchange:rates", async () => {
    const { redisStore, fakeRedis } = makeFakes();
    await syncExchangeRates({
      fetchExchangeRates: async () => ({
        usd: { name: "US Dollar", unit: "$", value: 75000, type: "fiat" as const },
      }),
      redis: fakeRedis as never,
    });
    expect(redisStore.get(KEYS.exchangeRates)).toBeDefined();
    expect(JSON.parse(redisStore.get(KEYS.exchangeRates)!).usd.value).toBe(75000);
  });
});

describe("syncExchanges", () => {
  const ex: Exchange = {
    id: "gdax",
    name: "Coinbase Exchange",
    logoUrl: "https://example.com/c.png",
    country: "United States",
    yearEstablished: 2012,
    trustScore: 10,
    trustScoreRank: 1,
    volume24hBtc: 15000,
    volume24hUsd: 15000 * 76000,
    url: "https://coinbase.com/",
    hasTradingIncentive: false,
    description: null,
    exchangeType: null,
    currencies: null,
    pairsCount: null,
    fiats: [],
    socials: null,
    source: "cg",
  };

  it("writes Redis snapshot and upserts each exchange", async () => {
    const redisStore = new Map<string, string>();
    const fakeRedis = { set: vi.fn(async (k: string, v: string) => { redisStore.set(k, v); return "OK"; }) };
    const upserts: string[] = [];
    const fakePrisma = {
      exchange: {
        upsert: vi.fn(async ({ where }: any) => { upserts.push(where.id); return {}; }),
      },
    };
    const result = await syncExchanges({
      fetchExchanges: async () => [ex, { ...ex, id: "binance", trustScoreRank: 2 }],
      btcUsd: 76000,
      redis: fakeRedis as never,
      prisma: fakePrisma as never,
    });
    // Curated exchanges (e.g. richamster) are prepended to the CoinGecko list.
    expect(result).toEqual({ count: 3 });
    expect(upserts).toEqual(["richamster", "gdax", "binance"]);
    expect(JSON.parse(redisStore.get("snapshot:exchanges:top100")!)).toHaveLength(3);
  });

  it("штампует строку временем выборки: по нему страница говорит возраст чисел", async () => {
    const updates: Record<string, unknown>[] = [];
    const fakePrisma = {
      exchange: {
        upsert: vi.fn(async ({ update }: any) => { updates.push(update); return {}; }),
      },
    };
    await syncExchanges({
      fetchExchanges: async () => [ex],
      btcUsd: 76000,
      redis: { set: vi.fn(async () => "OK") } as never,
      prisma: fakePrisma as never,
    });
    // Штамп был мёртв: ветка обновления его не писала, и у 537 бирж он стоял
    // старше двух недель — а страница печатает по нему «обновлено 189 д назад»
    // рядом с объёмом, снятым час назад (живой замер 2 декабря).
    for (const u of updates) expect(u.fetchedAt).toBeInstanceOf(Date);
  });
});

describe("syncAdminAddedPrices", () => {
  const row: MarketRow = {
    id: "myadmin", symbol: "ADM", name: "Admin Coin", logoUrl: null,
    rank: 9999, priceUsd: 1, marketCapUsd: 100, volume24hUsd: 10,
    circulatingSupply: null, totalSupply: null, maxSupply: null,
    pctChange1h: null, pctChange24h: null, pctChange7d: null,
    sparkline7d: null,
  };

  it("writes empty list and skips fetch when no admin ids", async () => {
    const redisStore = new Map<string, string>();
    const fakeRedis = { set: vi.fn(async (k: string, v: string) => { redisStore.set(k, v); return "OK"; }) };
    const fetchByIds = vi.fn(async () => []);
    const fakePrisma = makeFakes().fakePrisma;
    const result = await syncAdminAddedPrices({
      listAdminAddedIds: async () => [],
      fetchByIds: fetchByIds as never,
      redis: fakeRedis as never,
      prisma: fakePrisma as never,
    });
    expect(result).toEqual({ count: 0 });
    expect(fetchByIds).not.toHaveBeenCalled();
    expect(redisStore.get("snapshot:list:admin")).toBe("[]");
  });

  it("fetches and persists when admin ids exist", async () => {
    const { redisStore, fakeRedis, fakePrisma, createdSnapshots, upsertedCoins } = makeFakes();
    const fetchByIds = vi.fn(async (ids: string[]) => ids.map((id) => ({ ...row, id })));
    const result = await syncAdminAddedPrices({
      listAdminAddedIds: async () => ["coinx"],
      fetchByIds: fetchByIds as never,
      redis: fakeRedis as never,
      prisma: fakePrisma as never,
    });
    expect(result).toEqual({ count: 1 });
    expect(fetchByIds).toHaveBeenCalledWith(["coinx"]);
    expect(JSON.parse(redisStore.get("snapshot:list:admin")!)).toHaveLength(1);
    expect(upsertedCoins).toEqual([{ id: "coinx", rank: 9999 }]);
    expect(createdSnapshots).toEqual([{ coinId: "coinx", priceUsd: 1 }]);
  });
});

describe("syncCoinPaprikaExchanges", () => {
  const cpRichamster: CoinPaprikaExchange = {
    id: "richamster",
    name: "Richamster",
    type: ["cex"],
    description: "A team of crypto enthusiasts.",
    active: true,
    markets_data_fetched: true,
    adjusted_rank: 217,
    currencies: 24,
    fiats: [{ name: "Ukrainian Hryvnia", symbol: "UAH" }],
    volume24hUsd: 200_000,
    links: { twitter: ["https://twitter.com/Richamster_com"], website: ["https://richamster.com"] },
  };

  const cpNew: CoinPaprikaExchange = {
    id: "xeggex",
    name: "XeggeX",
    type: ["cex"],
    description: null,
    active: true,
    markets_data_fetched: true,
    adjusted_rank: 3,
    currencies: 50,
    fiats: [],
    volume24hUsd: 5_000_000,
    links: { website: ["https://xeggex.com"] },
  };

  it("creates a new row for CP-only exchange and enriches existing one only on nulls", async () => {
    const existing: Record<string, any> = {
      richamster: {
        id: "richamster", name: "Richamster.com", description: null, exchangeType: null,
        currencies: null, pairsCount: null, fiats: [], socials: null, source: "curated",
      },
    };
    const updates: any[] = [];
    const creates: any[] = [];
    const fakePrisma = {
      exchange: {
        findMany: vi.fn(async () => Object.keys(existing).map((id) => ({ id }))),
        findUnique: vi.fn(async ({ where }: any) => existing[where.id] ?? null),
        update: vi.fn(async ({ where, data }: any) => { updates.push({ id: where.id, data }); return {}; }),
        create: vi.fn(async ({ data }: any) => { creates.push(data); return {}; }),
      },
    };
    const result = await syncCoinPaprikaExchanges({
      fetchAll: async () => [cpRichamster, cpNew],
      fetchDetail: async (id) => ({ ...(id === "xeggex" ? cpNew : cpRichamster), pairsCount: 120, markets: [] }),
      prisma: { ...fakePrisma, exchangeMarket: { upsert: vi.fn(async () => ({})) } } as never,
      minVolumeUsd: 100_000,
      btcUsd: 50_000,
      detailCallBudget: 100,
    });

    expect(result.enriched).toBe(1);
    expect(result.created).toBe(1);

    expect(updates).toHaveLength(1);
    expect(updates[0].id).toBe("richamster");
    expect(updates[0].data.description).toBe("A team of crypto enthusiasts.");
    expect(updates[0].data.exchangeType).toBe("CEX");
    expect(updates[0].data.currencies).toBe(24);
    expect(updates[0].data.pairsCount).toBe(120);
    expect(updates[0].data.fiats).toEqual(["UAH"]);
    expect(updates[0].data.socials).toEqual({ twitter: "https://twitter.com/Richamster_com", website: "https://richamster.com" });
    expect(updates[0].data.source).toBeUndefined();
    expect(updates[0].data.name).toBeUndefined();
    expect(updates[0].data.url).toBeUndefined();

    expect(creates).toHaveLength(1);
    expect(creates[0].id).toBe("xeggex");
    expect(creates[0].source).toBe("cp");
    expect(creates[0].name).toBe("XeggeX");
    expect(creates[0].url).toBe("https://xeggex.com");
    expect(creates[0].volume24hUsd).toBe(5_000_000);
    expect(creates[0].volume24hBtc).toBe(100);
    expect(creates[0].pairsCount).toBe(120);
    expect(creates[0].logoUrl).toBe("https://static.coinpaprika.com/exchange/xeggex/logo.png");
  });

  it("строку, различающуюся только разделителем, обновляет, а не плодит двойника", async () => {
    // Живой случай 25 ноября: у CoinPaprika `bybit-spot`, у нас `bybit_spot` —
    // карта псевдонимов писана руками и нового такого ключа не знает, поэтому
    // прогон заводил вторую строку той же биржи.
    const cpTwin: CoinPaprikaExchange = { ...cpNew, id: "freshdex-spot", name: "FreshDEX (Spot)" };
    const existing: Record<string, any> = {
      freshdex_spot: {
        id: "freshdex_spot", name: "FreshDEX", description: null, exchangeType: null,
        currencies: null, pairsCount: null, fiats: [], socials: null, source: "cg",
      },
    };
    const updates: any[] = [];
    const creates: any[] = [];
    const result = await syncCoinPaprikaExchanges({
      fetchAll: async () => [cpTwin],
      fetchDetail: async () => null,
      prisma: {
        exchange: {
          findMany: vi.fn(async () => Object.keys(existing).map((id) => ({ id }))),
          findUnique: vi.fn(async ({ where }: any) => existing[where.id] ?? null),
          update: vi.fn(async ({ where, data }: any) => { updates.push({ id: where.id, data }); return {}; }),
          create: vi.fn(async ({ data }: any) => { creates.push(data); return {}; }),
        },
        exchangeMarket: { upsert: vi.fn(async () => ({})) },
      } as never,
      minVolumeUsd: 100_000,
      btcUsd: 50_000,
      detailCallBudget: 100,
    });

    expect(result.created).toBe(0);
    expect(result.enriched).toBe(1);
    expect(creates).toHaveLength(0);
    expect(updates[0].id).toBe("freshdex_spot");
  });

  it("незнакомую биржу заводит под её же ключом, а не притягивает к похожей", async () => {
    const creates: any[] = [];
    const result = await syncCoinPaprikaExchanges({
      fetchAll: async () => [cpNew],
      fetchDetail: async () => null,
      prisma: {
        exchange: {
          findMany: vi.fn(async () => [{ id: "binance" }, { id: "gdax" }]),
          findUnique: vi.fn(async () => null),
          update: vi.fn(async () => ({})),
          create: vi.fn(async ({ data }: any) => { creates.push(data); return {}; }),
        },
        exchangeMarket: { upsert: vi.fn(async () => ({})) },
      } as never,
      minVolumeUsd: 100_000,
      btcUsd: 50_000,
      detailCallBudget: 100,
    });
    expect(result.created).toBe(1);
    expect(creates[0].id).toBe("xeggex");
  });

  it("skips rows under the volume threshold", async () => {
    const fakePrisma = {
      exchange: {
        findMany: vi.fn(async () => []),
        findUnique: vi.fn(),
        update: vi.fn(),
        create: vi.fn(),
      },
    };
    const result = await syncCoinPaprikaExchanges({
      fetchAll: async () => [{ ...cpNew, volume24hUsd: 5_000 }],
      fetchDetail: async () => null,
      prisma: { ...fakePrisma, exchangeMarket: { upsert: vi.fn() } } as never,
      minVolumeUsd: 100_000,
      btcUsd: 50_000,
      detailCallBudget: 100,
    });
    expect(result).toEqual({ created: 0, enriched: 0, skipped: 1, marketsUpserted: 0, detailsAttempted: 0, detailsOk: 0, quotaExhausted: false });
    expect(fakePrisma.exchange.findUnique).not.toHaveBeenCalled();
  });

  it("honors CP_TO_CG_ALIAS for known divergent ids", async () => {
    const existing: Record<string, any> = {
      gdax: { id: "gdax", name: "Coinbase Exchange", description: null, exchangeType: null, currencies: null, pairsCount: null, fiats: [], socials: null, source: "cg" },
    };
    const updates: any[] = [];
    const fakePrisma = {
      exchange: {
        findMany: vi.fn(async () => Object.keys(existing).map((id) => ({ id }))),
        findUnique: vi.fn(async ({ where }: any) => existing[where.id] ?? null),
        update: vi.fn(async ({ where, data }: any) => { updates.push({ id: where.id, data }); return {}; }),
        create: vi.fn(),
      },
    };
    await syncCoinPaprikaExchanges({
      fetchAll: async () => [{ ...cpNew, id: "coinbase", name: "Coinbase" }],
      fetchDetail: async () => ({ ...cpNew, id: "coinbase", name: "Coinbase", pairsCount: 200, markets: [] }),
      prisma: { ...fakePrisma, exchangeMarket: { upsert: vi.fn() } } as never,
      minVolumeUsd: 100_000,
      btcUsd: 50_000,
      detailCallBudget: 100,
    });
    expect(updates).toHaveLength(1);
    expect(updates[0].id).toBe("gdax");
    expect(fakePrisma.exchange.create).not.toHaveBeenCalled();
  });
});

describe("syncCardedCoinPrices", () => {
  it("пишет снимок и ключ монеты, но не трогает общий список", async () => {
    const { redisStore, fakeRedis, fakePrisma, createdSnapshots } = makeFakes();
    const glmr: MarketRow = { ...row, id: "moonbeam", symbol: "GLMR", name: "Moonbeam", rank: 312 };
    const res = await syncCardedCoinPrices({
      listStaleCardedIds: async () => ["moonbeam"],
      fetchByIds: async (ids) => (ids.includes("moonbeam") ? [glmr] : []),
      redis: fakeRedis as never,
      prisma: fakePrisma as never,
    });
    expect(res.count).toBe(1);
    expect(createdSnapshots).toEqual([{ coinId: "moonbeam", priceUsd: glmr.priceUsd }]);
    expect(redisStore.get(KEYS.coin("moonbeam"))).toBeDefined();
    // Таблица на главной обещает «Top Layer-1» — монета из-за сотни в неё не дописывается.
    expect(redisStore.has(KEYS.adminAddedList)).toBe(false);
    expect(redisStore.has(KEYS.topList)).toBe(false);
  });

  it("ничего не запрашивает, когда нечего освежать", async () => {
    const { fakeRedis, fakePrisma } = makeFakes();
    const fetchByIds = vi.fn(async () => [] as MarketRow[]);
    const res = await syncCardedCoinPrices({
      listStaleCardedIds: async () => [],
      fetchByIds,
      redis: fakeRedis as never,
      prisma: fakePrisma as never,
    });
    expect(res.count).toBe(0);
    expect(fetchByIds).not.toHaveBeenCalled();
  });
});

describe("staleCardedIds", () => {
  const now = new Date("2026-11-18T10:00:00Z");

  it("берёт монету без снимка вовсе", () => {
    expect(staleCardedIds([{ coinId: "secret", lastSnapshotAt: null }], now)).toEqual(["secret"]);
  });

  it("берёт монету, снимок которой старше часа", () => {
    const rows = [
      { coinId: "moonbeam", lastSnapshotAt: new Date("2026-11-18T08:30:00Z") },
      { coinId: "bitcoin", lastSnapshotAt: new Date("2026-11-18T09:55:00Z") },
    ];
    // Главный прогон ходит раз в десять минут, поэтому монета из сотни сюда не попадает.
    expect(staleCardedIds(rows, now)).toEqual(["moonbeam"]);
  });

  it("не возвращает одну монету дважды", () => {
    const rows = [
      { coinId: "saga-2", lastSnapshotAt: null },
      { coinId: "saga-2", lastSnapshotAt: null },
    ];
    expect(staleCardedIds(rows, now)).toEqual(["saga-2"]);
  });
});

describe("syncCoinMetadata", () => {
  const detail = {
    id: "old",
    descriptionEn: "описание",
    websiteUrl: null,
    explorerUrl: null,
    whitepaperUrl: null,
    githubUrl: null,
    twitterUrl: null,
    redditUrl: null,
  };
  const prismaStub = (coins: Array<{ id: string; metadataFetchedAt: Date | null }>) => {
    const updates: Array<{ id: string; data: Record<string, unknown> }> = [];
    return {
      updates,
      coin: {
        findMany: async () => coins,
        update: async (args: { where: { id: string }; data: Record<string, unknown> }) => {
          updates.push({ id: args.where.id, data: args.data });
          return {};
        },
      },
    };
  };
  const noSleep = async () => {};

  it("монета, которой нет в каталоге источника, скрывается — и больше не стоит вызова каждый прогон", async () => {
    const prisma = prismaStub([{ id: "coinex-token", metadataFetchedAt: null }]);
    const r = await syncCoinMetadata({
      fetchCoinDetail: async () => {
        throw new CgHttpError(404, "/coins/coinex-token", '{"error":"coin not found"}');
      },
      lastPricedAt: async () => null,
      prisma: prisma as never,
      sleep: noSleep,
    });
    expect([r.updated, r.failed, r.retired]).toEqual([0, 0, 1]);
    expect(prisma.updates).toEqual([{ id: "coinex-token", data: { isActive: false } }]);
  });

  it("404 у монеты со свежей ценой монету не скрывает: цену ей кто-то пишет, значит ключ жив", async () => {
    const prisma = prismaStub([{ id: "bitcoin", metadataFetchedAt: null }]);
    const r = await syncCoinMetadata({
      fetchCoinDetail: async () => {
        throw new CgHttpError(404, "/coins/bitcoin", '{"error":"coin not found"}');
      },
      lastPricedAt: async () => new Date(Date.now() - 60_000),
      prisma: prisma as never,
      sleep: noSleep,
    });
    expect([r.updated, r.failed, r.retired]).toEqual([0, 1, 0]);
    expect(prisma.updates).toEqual([]);
  });

  it("без проверки цены 404 остаётся сбоем: не зная, жив ли ключ, монету не скрываем", async () => {
    const prisma = prismaStub([{ id: "coinex-token", metadataFetchedAt: null }]);
    const r = await syncCoinMetadata({
      fetchCoinDetail: async () => {
        throw new CgHttpError(404, "/coins/coinex-token", '{"error":"coin not found"}');
      },
      prisma: prisma as never,
      sleep: noSleep,
    });
    expect([r.failed, r.retired]).toEqual([1, 0]);
    expect(prisma.updates).toEqual([]);
  });

  it("429 монету не скрывает никогда: это про частоту, а не про существование", async () => {
    const prisma = prismaStub([{ id: "coinex-token", metadataFetchedAt: null }]);
    const r = await syncCoinMetadata({
      fetchCoinDetail: async () => {
        throw new CgHttpError(429, "/coins/coinex-token", "rate limit");
      },
      lastPricedAt: async () => null,
      prisma: prisma as never,
      sleep: noSleep,
    });
    expect([r.failed, r.retired]).toEqual([1, 0]);
    expect(prisma.updates).toEqual([]);
  });

  it("свежие метаданные пропускаются, ветхие пишутся", async () => {
    const prisma = prismaStub([
      { id: "fresh", metadataFetchedAt: new Date() },
      { id: "old", metadataFetchedAt: new Date(Date.now() - 30 * 24 * 3600_000) },
    ]);
    const r = await syncCoinMetadata({
      fetchCoinDetail: async () => detail,
      prisma: prisma as never,
      sleep: noSleep,
    });
    expect([r.updated, r.skipped, r.failed, r.retired]).toEqual([1, 1, 0, 0]);
    expect(prisma.updates[0]!.id).toBe("old");
  });
});

describe("syncCoinPaprikaExchanges — исчерпанный запас на подробностях", () => {
  const cpRow = (id: string, volume: number): CoinPaprikaExchange => ({
    id,
    name: id,
    type: ["cex", "spot"],
    description: null,
    active: true,
    markets_data_fetched: true,
    adjusted_rank: 1,
    currencies: 10,
    fiats: [],
    volume24hUsd: volume,
    links: {},
  });
  const prismaStub = () => ({
    exchange: {
      findMany: async () => [{ id: "a" }, { id: "b" }, { id: "c" }],
      findUnique: async () => ({
        id: "a",
        description: "есть",
        exchangeType: "CEX",
        currencies: 1,
        pairsCount: 1,
        fiats: ["USD"],
        socials: {},
        source: "cp",
      }),
      update: async () => ({}),
      create: async () => ({}),
    },
    exchangeMarket: { upsert: async () => ({}) },
  });

  it("отказ по запасу не тонет: обход доходит до конца, но подробностей больше не просит", async () => {
    const asked: string[] = [];
    const r = await syncCoinPaprikaExchanges({
      fetchAll: async () => [cpRow("a", 3e6), cpRow("b", 2e6), cpRow("c", 1e6)],
      fetchDetail: async (id) => {
        asked.push(id);
        throw new CpHttpError(402, `/exchanges/${id}`, '{"error":"This plan has 20000 monthly requests limit, your requests rate is: 20003.000000."}');
      },
      prisma: prismaStub() as never,
      minVolumeUsd: 100_000,
      btcUsd: 50_000,
      detailCallBudget: 10,
    });
    // Спросили один раз: ответ «запас исчерпан» относится ко всей службе, а не к бирже.
    expect(asked).toEqual(["a"]);
    expect(r.quotaExhausted).toBe(true);
    // Числа из списка записаны всем трём: они пришли одним запросом и уже у нас.
    expect([r.enriched, r.detailsOk]).toEqual([3, 0]);
  });

  it("обычный отказ по одной бирже остаётся её отказом: остальных спрашиваем", async () => {
    const asked: string[] = [];
    const r = await syncCoinPaprikaExchanges({
      fetchAll: async () => [cpRow("a", 3e6), cpRow("b", 2e6)],
      fetchDetail: async (id) => {
        asked.push(id);
        return null;
      },
      prisma: prismaStub() as never,
      minVolumeUsd: 100_000,
      btcUsd: 50_000,
      detailCallBudget: 10,
    });
    expect(asked).toEqual(["a", "b"]);
    expect([r.quotaExhausted, r.detailsOk, r.detailsAttempted]).toEqual([false, 0, 2]);
  });
});
