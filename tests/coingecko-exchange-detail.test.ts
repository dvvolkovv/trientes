import { describe, expect, it } from "vitest";

import { parseCgExchangeDetail } from "@/lib/coingecko-exchange-detail";

/**
 * Разбор подробностей биржи у CoinGecko. Числа, за которыми проект ходил в
 * платную CoinPaprika, эта служба отдаёт бесплатно — но форма ответа чужая, и
 * догадка о ней обязана падать громко (урок AV).
 */
const ticker = (over: Record<string, unknown> = {}) => ({
  base: "BTC",
  target: "USDT",
  market: { name: "Binance", identifier: "binance" },
  last: 91000,
  volume: 1200,
  converted_last: { usd: 91010 },
  converted_volume: { usd: 109_212_000 },
  trade_url: "https://www.binance.com/en/trade/BTC_USDT",
  last_traded_at: "2026-12-02T20:00:00+00:00",
  is_stale: false,
  is_anomaly: false,
  ...over,
});

const body = (over: Record<string, unknown> = {}) => ({
  name: "Binance",
  pairs: 1379,
  coins: 535,
  trade_volume_24h_btc: 110498.15,
  tickers: [ticker()],
  ...over,
});

describe("parseCgExchangeDetail", () => {
  it("читает число пар, число монет и рынки", () => {
    const d = parseCgExchangeDetail(body());
    expect(d).not.toBeNull();
    expect(d!.pairsCount).toBe(1379);
    expect(d!.currencies).toBe(535);
    expect(d!.markets).toHaveLength(1);
    expect(d!.markets[0]).toMatchObject({
      pair: "BTC/USDT",
      baseSymbol: "BTC",
      quoteSymbol: "USDT",
      priceUsd: 91010,
      volumeUsd24h: 109_212_000,
      outlier: false,
      marketUrl: "https://www.binance.com/en/trade/BTC_USDT",
    });
    expect(d!.markets[0].lastTradedAt?.toISOString()).toBe("2026-12-02T20:00:00.000Z");
  });

  it("объём не читаем вовсе: его пишет список бирж, и автор числа один", () => {
    const d = parseCgExchangeDetail(body());
    expect(d).not.toHaveProperty("volume24hUsd");
  });

  it("подозрительную и замершую пару помечает, а не выбрасывает", () => {
    const d = parseCgExchangeDetail(body({ tickers: [ticker({ is_anomaly: true }), ticker({ base: "ETH", is_stale: true })] }));
    expect(d!.markets.map((m) => m.outlier)).toEqual([true, true]);
  });

  it("пару без цены или без объёма не пишет: пустая строка в таблице ничего не говорит", () => {
    const d = parseCgExchangeDetail(
      body({
        tickers: [
          ticker({ converted_last: { usd: 0 } }),
          ticker({ base: "ETH", converted_volume: {} }),
          ticker({ base: "SOL" }),
        ],
      }),
    );
    expect(d!.markets.map((m) => m.baseSymbol)).toEqual(["SOL"]);
  });

  it("тикер чужой формы пропускается, остальные читаются", () => {
    const d = parseCgExchangeDetail(body({ tickers: [{ base: "BTC" }, ticker({ base: "XRP" })] }));
    expect(d!.markets.map((m) => m.baseSymbol)).toEqual(["XRP"]);
  });

  it("не объект, нет имени или нет числа пар — не ответ", () => {
    expect(parseCgExchangeDetail(null)).toBeNull();
    expect(parseCgExchangeDetail([])).toBeNull();
    expect(parseCgExchangeDetail(body({ name: 42 }))).toBeNull();
    // Служба, у которой пропало число пар, молчит об этом числе, а не о нуле.
    expect(parseCgExchangeDetail(body({ pairs: null }))?.pairsCount).toBeNull();
  });

  it("ноль пар числом не считается: это пустота службы, а не измерение", () => {
    // Живой случай 2 декабря: у `lcx` служба отдаёт pairs 0, coins 0 и пустой
    // список тикеров. «0 пар» на карточке читается как утверждение, которого
    // никто не делал (то же решение, что `levelFor(null)` в BD).
    const d = parseCgExchangeDetail(body({ pairs: 0, coins: 0, tickers: [] }));
    expect(d!.pairsCount).toBeNull();
    expect(d!.currencies).toBeNull();
  });

  it("тикеров нет вовсе — это законный ответ, а не сбой", () => {
    const d = parseCgExchangeDetail(body({ tickers: [] }));
    expect(d!.markets).toEqual([]);
    expect(d!.pairsCount).toBe(1379);
  });

  it("битый штамп сделки не роняет пару", () => {
    const d = parseCgExchangeDetail(body({ tickers: [ticker({ last_traded_at: "позавчера" })] }));
    expect(d!.markets[0].lastTradedAt).toBeNull();
  });
});
