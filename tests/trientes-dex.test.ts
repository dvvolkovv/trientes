import { describe, expect, it } from "vitest";
import {
  decodeCoins,
  decodePairs,
  decodeQuote,
  decodeTickers,
  readPairPrice,
  type FetchLike,
} from "../src/lib/trientes-dex";

import {
  COINS,
  COINS_V2,
  COINS_V3_CLOSED,
  PAIRS,
  PAIRS_V3_CLOSED,
  QUOTE_OK,
  QUOTE_OK_V3,
  QUOTE_OK_V3_BUY,
  QUOTE_REFUSED,
  TICKERS,
  TICKERS_V2,
  TICKERS_V3_CLOSED,
  COINS_V4,
  PAIRS_V4,
  TICKERS_V4,
} from "./fixtures/trientes-dex";

describe("decodeTickers", () => {
  it("читает десять тикеров живого реестра", () => {
    const t = decodeTickers(TICKERS);
    expect(t).toHaveLength(10);
    expect(t[0]).toEqual({ id: 0, symbol: "BTC", decimals: 8, open: true, markupPpm: 2500 });
    expect(t[9]).toEqual({ id: 9, symbol: "TAL", decimals: 12, open: true, markupPpm: 2500 });
  });

  it("не принимает обрезанный ответ", () => {
    expect(() => decodeTickers(TICKERS.slice(0, 40))).toThrow();
  });
});

describe("decodePairs", () => {
  it("читает четырнадцать пар в ориентации сети", () => {
    const p = decodePairs(PAIRS);
    expect(p).toHaveLength(14);
    expect(p).toContainEqual({ base: 9, quote: 2 }); // TAL/USDT
    expect(p).not.toContainEqual({ base: 2, quote: 9 });
  });
});

describe("decodeCoins", () => {
  it("находит хвост каждой записи и сверяет знаки с реестром тикеров", () => {
    const coins = decodeCoins(COINS, decodeTickers(TICKERS));
    expect(coins).toHaveLength(10);
    expect(coins.map((c) => c.symbol)).toEqual([
      "BTC", "ETH", "USDT", "USDC", "LINK", "USDS", "UNI", "LTC", "DOT", "TAL",
    ]);
    expect(coins[9]).toEqual({ id: 9, ticker: 9, symbol: "TAL", decimals: 12, open: true });
  });

  it("читает реестр 2026-11-18: девятнадцать монет, номера не по порядку", () => {
    const coins = decodeCoins(COINS_V2, decodeTickers(TICKERS_V2));
    expect(coins).toHaveLength(19);
    // Последние две монеты завелись позже и получили номера вне ряда: опираться
    // на «следом идёт номер k+1» нельзя.
    expect(coins.map((c) => c.id).slice(-3)).toEqual([16, 34, 35]);
    expect(coins[17]).toEqual({ id: 34, ticker: 15, symbol: "AVAX", decimals: 18, open: true });
    expect(coins[18]).toEqual({ id: 35, ticker: 16, symbol: "HYPE", decimals: 18, open: true });
  });

  it("знаки берёт у монеты, а не у тикера: USDT на BNB — восемнадцать", () => {
    const coins = decodeCoins(COINS_V2, decodeTickers(TICKERS_V2));
    const usdt = coins.filter((c) => c.symbol === "USDT");
    // Один и тот же тикер на трёх сетях: Ethereum (6), BNB (18), Tron (6).
    expect(usdt.map((c) => c.decimals)).toEqual([6, 18, 6]);
    expect(decodeTickers(TICKERS_V2).find((t) => t.symbol === "USDT")!.decimals).toBe(6);
  });

  it("отказывается разбирать, когда тикеры не те — неизвестный тикер ломает хвост", () => {
    const wrong = decodeTickers(TICKERS).map((t) => ({ ...t, id: t.id + 100 }));
    expect(() => decodeCoins(COINS, wrong)).toThrow();
  });

  it("не принимает обрезанный ответ", () => {
    expect(() => decodeCoins(COINS_V2.slice(0, 600), decodeTickers(TICKERS_V2))).toThrow();
  });

  it("читает реестр 2026-12-17: монета без заданных границ заявки не роняет разбор", () => {
    const tickers = decodeTickers(TICKERS_V4);
    const coins = decodeCoins(COINS_V4, tickers);
    expect(coins).toHaveLength(23);
    // XMR завели закрытым и без границ заявки — на строгой попытке его хвост
    // отвергался, и вместе с ним отвергался весь список монет.
    expect(coins.at(-1)).toEqual({ id: 44, ticker: 20, symbol: "XMR", decimals: 12, open: false });
    // Торговлю TAL к этому дню снова открыли.
    expect(coins.find((c) => c.symbol === "TAL")).toEqual({
      id: 9, ticker: 9, symbol: "TAL", decimals: 12, open: true,
    });
  });

  it("во всяком живом снимке начал ровно столько, сколько монет: разбивка однозначна", () => {
    // На этом и стоит разбор: пока начал ровно по числу монет, хвост читается, а
    // не выбирается, и границы заявки ни на что не влияют.
    for (const [coins, tickers] of [
      [COINS, TICKERS],
      [COINS_V2, TICKERS_V2],
      [COINS_V3_CLOSED, TICKERS_V3_CLOSED],
      [COINS_V4, TICKERS_V4],
    ] as const) {
      const declared = parseInt(coins.slice(2, 4), 16) >> 2;
      expect(decodeCoins(coins, decodeTickers(tickers))).toHaveLength(declared);
    }
  });

  it("хвост с незнакомым тикером не принимается и при однозначной разбивке", () => {
    // Подменяем тикер последней записи на номер, которого в реестре нет: это
    // единственное, чем хвост можно опровергнуть, когда границы не проверяются.
    const body = COINS_V4.slice(2);
    const at = (body.length / 2 - 35) * 2;
    const broken = "0x" + body.slice(0, at) + "fe" + body.slice(at + 2);
    expect(() => decodeCoins(broken, decodeTickers(TICKERS_V4))).toThrow();
  });
});

describe("decodeQuote", () => {
  it("раскладывает пять чисел котировки", () => {
    const q = decodeQuote(QUOTE_OK);
    if ("error" in q) throw new Error("ожидался Ok");
    // Живое чтение: 1 TAL отдаётся за 11 929,6719 USDT до вычетов.
    expect(Number(q.price) / 1e18).toBeCloseTo(11929.6719, 4);
    expect(q.net).toBe(q.gross - q.markupFee - q.networkFee);
  });

  it("отказ рантайма по границам заявки — не число, а код", () => {
    expect(decodeQuote(QUOTE_REFUSED)).toEqual({ error: "quote_refused", variant: 4 });
  });

  it("читает ответ с шестым числом: рантайм дописал поле в конец", () => {
    const q = decodeQuote(QUOTE_OK_V3);
    if ("error" in q) throw new Error("ожидался Ok");
    // Живое чтение 2026-11-25: 1 TAL отдаётся за 11 780,2504 USDT до вычетов.
    expect(Number(q.price) / 1e18).toBeCloseTo(11780.2504, 4);
    expect(q.net).toBe(q.gross - q.markupFee - q.networkFee);
  });

  it("лишние числа в конце не мешают, пока первые пять сходятся", () => {
    const q = decodeQuote(QUOTE_OK_V3 + "ff".repeat(32));
    if ("error" in q) throw new Error("ожидался Ok");
    expect(Number(q.price) / 1e18).toBeCloseTo(11780.2504, 4);
  });

  it("поле, вставленное в начало, отвергается: арифметика не сходится", () => {
    // Приписать поле в конец безопасно, вставить в начало — нет: тогда цена и
    // выдача читались бы с чужих мест. Это ловит охранник, а не длина ответа.
    const shifted = "0x00" + "00".repeat(16) + QUOTE_OK_V3.slice(4);
    expect(() => decodeQuote(shifted)).toThrow();
  });

  it("не принимает ответ не из целых чисел и короче пяти", () => {
    expect(() => decodeQuote(QUOTE_OK_V3.slice(0, 100))).toThrow();
    expect(() => decodeQuote("0x00" + "00".repeat(16 * 4))).toThrow();
  });
});

/** Узел-заглушка: отдаёт снимки реестра, а котировки — очередью ответов. */
function nodeOf(quotes: string[]): { fetch: FetchLike; quoteCalls: () => number } {
  const queue = [...quotes];
  let asked = 0;
  const fetchImpl: FetchLike = async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as { params: [string, string] };
    const map: Record<string, string> = {
      SwapApi_tickers: TICKERS,
      SwapApi_pairs: PAIRS,
      SwapApi_coins: COINS,
    };
    let result = map[body.params[0]];
    if (body.params[0] === "SwapApi_quote") {
      asked += 1;
      result = queue.shift() ?? QUOTE_REFUSED;
    }
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { status: 200 });
  };
  return { fetch: fetchImpl, quoteCalls: () => asked };
}

const REGISTRY = {
  tickers: decodeTickers(TICKERS),
  coins: decodeCoins(COINS, decodeTickers(TICKERS)),
  pairs: decodePairs(PAIRS),
};

describe("readPairPrice", () => {
  it("берёт середину двух направлений и считает спред", async () => {
    const node = nodeOf([QUOTE_OK, QUOTE_OK]);
    const r = await readPairPrice(REGISTRY, "TAL", "USDT", node.fetch);
    if ("error" in r) throw new Error(r.error);
    expect(r.pair).toBe("TAL/USDT");
    expect(r.price).toBeCloseTo(11929.6719, 4);
    expect(r.spreadPct).toBe(0);
    expect(r.markupPct).toBe(0.3); // 2500 ppm у TAL + 500 ppm у USDT
    expect(node.quoteCalls()).toBe(2);
  });

  it("пара, которой сеть не котирует, — отказ, а не выдуманная цена", async () => {
    const node = nodeOf([]);
    expect(await readPairPrice(REGISTRY, "TAL", "LINK", node.fetch)).toEqual({ error: "pair_not_found" });
  });

  // Закрытая монета — свой код: цену по ней больше никто не подтверждает, и
  // прежний `pair_not_found` прятал это среди нормы (слайс FM).
  it("закрытая монета отвечает coin_closed, а не pair_not_found", async () => {
    const node = nodeOf([]);
    const closed = {
      ...REGISTRY,
      coins: REGISTRY.coins.map((c) => (c.symbol === "TAL" ? { ...c, open: false } : c)),
    };
    expect(await readPairPrice(closed, "TAL", "USDT", node.fetch)).toEqual({ error: "coin_closed" });
    expect(await readPairPrice(closed, "ZZZ", "USDT", node.fetch)).toEqual({
      error: "pair_not_found",
    });
    expect(node.quoteCalls()).toBe(0);
  });

  // Два выключателя обмена, и живой снимок 10 декабря держит оба состояния
  // разом: у TAL закрыта монета при открытом тикере (торгуют обёртку в сети
  // Trientes), у EURE закрыты и тикер, и монета (актив не торгуют вовсе).
  // Один код на оба говорил бы про TAL то, что верно только для EURE.
  it("закрытый тикер и закрытая монета — разные коды", async () => {
    const node = nodeOf([]);
    const tickers = decodeTickers(TICKERS_V3_CLOSED);
    const live = {
      tickers,
      coins: decodeCoins(COINS_V3_CLOSED, tickers),
      pairs: decodePairs(PAIRS_V3_CLOSED),
    };
    expect(tickers.find((t) => t.symbol === "TAL")?.open).toBe(true);
    expect(live.coins.find((c) => c.symbol === "TAL")?.open).toBe(false);
    expect(await readPairPrice(live, "TAL", "USDT", node.fetch)).toEqual({ error: "coin_closed" });
    expect(await readPairPrice(live, "EURE", "USDT", node.fetch)).toEqual({
      error: "asset_closed",
    });
    expect(node.quoteCalls()).toBe(0);
  });

  it("перебирает размеры заявки, пока сеть не примет один", async () => {
    const node = nodeOf([QUOTE_REFUSED, QUOTE_REFUSED, QUOTE_OK, QUOTE_OK]);
    const r = await readPairPrice(REGISTRY, "TAL", "USDT", node.fetch);
    if ("error" in r) throw new Error(r.error);
    expect(r.price).toBeCloseTo(11929.6719, 4);
    expect(node.quoteCalls()).toBe(4);
  });

  it("ответ нового рантайма читается целиком: середина двух направлений", async () => {
    const node = nodeOf([QUOTE_OK_V3, QUOTE_OK_V3_BUY]);
    const r = await readPairPrice(REGISTRY, "TAL", "USDT", node.fetch);
    if ("error" in r) throw new Error(r.error);
    expect(r.price).toBeCloseTo((11780.2503819 + 11898.6448581) / 2, 4);
    expect(r.spreadPct).toBeLessThan(2);
  });

  it("нечитаемый ответ котировки называет котировку, а не реестр", async () => {
    const node = nodeOf(["0x00" + "00".repeat(16 * 4)]);
    const r = await readPairPrice(REGISTRY, "TAL", "USDT", node.fetch);
    expect(r).toEqual({ error: "quote_unreadable" });
    // Перебор размеров заявки прекращается: сбой разбора не лечится суммой.
    expect(node.quoteCalls()).toBe(1);
  });

  it("все размеры отвергнуты — честный код отказа, а не ноль", async () => {
    const node = nodeOf([]);
    const r = await readPairPrice(REGISTRY, "TAL", "USDT", node.fetch);
    expect(r).toEqual({ error: "quote_refused" });
  });
});
