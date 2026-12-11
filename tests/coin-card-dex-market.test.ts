import { describe, expect, it } from "vitest";
import {
  dexTradeUrl,
  isOwnDexMarket,
  OWN_DEX_NAME,
  readOwnDexMarket,
  syncOwnDexMarkets,
  type PrismaLike,
} from "../src/lib/coin-card-dex-market";
import type { FetchLike } from "../src/lib/trientes-dex";
import {
  COINS,
  COINS_V3_CLOSED,
  PAIRS,
  PAIRS_V3_CLOSED,
  QUOTE_OK,
  QUOTE_REFUSED,
  TICKERS,
  TICKERS_V3_CLOSED,
} from "./fixtures/trientes-dex";

const NOW = new Date("2026-11-11T20:00:00.000Z");

/** Ряд свечей службы заявок: час назад и два часа назад, по сделке в каждой. */
const CANDLES = (
  now: Date,
  symbol: string,
  volumes: [number, number],
  closes: [number, number] = [100, 110],
) => ({
  source: "trientes",
  symbol,
  interval: "1h",
  candles: [
    {
      time: Math.floor(now.getTime() / 1000) - 7200,
      open: closes[0],
      high: closes[0],
      low: closes[0],
      close: closes[0],
      volume: volumes[0],
    },
    {
      time: Math.floor(now.getTime() / 1000) - 3600,
      open: closes[1],
      high: closes[1],
      low: closes[1],
      close: closes[1],
      volume: volumes[1],
    },
  ],
});

/**
 * Узел-заглушка: реестр из снимков, котировки — очередью, свечи — по адресу.
 * Список пар службы собирается из ключей переданных рядов: так заглушка не
 * может обещать пару, ряда у которой нет.
 */
function nodeOf(quotes: string[], series?: Record<string, unknown>): FetchLike {
  const queue = [...quotes];
  return async (url, init) => {
    if (!init?.body) {
      // Это служба заявок, а не узел: список пар или ряд одной пары.
      if (series === undefined) return new Response("no series", { status: 404 });
      const path = String(url);
      if (path.endsWith("/candles")) {
        const pairs = Object.keys(series).map((key) => {
          const [base, quote] = key.split("-");
          return { key, base, quote, via: key.includes("TAL") && key !== "TAL-USDT" ? "USDT" : undefined };
        });
        return new Response(JSON.stringify({ pairs }), { status: 200 });
      }
      const key = /\/candles\/([A-Z0-9-]+)\/1h$/.exec(path)?.[1];
      const row = key ? series[key] : undefined;
      if (!row) return new Response("no series", { status: 404 });
      return new Response(JSON.stringify(row), { status: 200 });
    }
    const body = JSON.parse(String(init?.body)) as { params: [string, string] };
    const map: Record<string, string> = {
      SwapApi_tickers: TICKERS,
      SwapApi_pairs: PAIRS,
      SwapApi_coins: COINS,
    };
    const result =
      body.params[0] === "SwapApi_quote" ? (queue.shift() ?? QUOTE_REFUSED) : map[body.params[0]];
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { status: 200 });
  };
}

/** Узел, отдающий живой снимок 10 декабря: TAL закрыт, остальные монеты открыты. */
function closedNode(quotes: string[] = []): FetchLike {
  const queue = [...quotes];
  return async (url, init) => {
    if (String(url).includes("/exchange-api/")) {
      return new Response(JSON.stringify({ pairs: [] }), { status: 200 });
    }
    const body = JSON.parse(String(init?.body)) as { params: [string, string] };
    const map: Record<string, string> = {
      SwapApi_tickers: TICKERS_V3_CLOSED,
      SwapApi_pairs: PAIRS_V3_CLOSED,
      SwapApi_coins: COINS_V3_CLOSED,
    };
    const result =
      body.params[0] === "SwapApi_quote" ? (queue.shift() ?? QUOTE_REFUSED) : map[body.params[0]];
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { status: 200 });
  };
}

function prismaOf(rows: Array<{ id: string; symbol: string }>, existing: string | null = null) {
  const writes: Array<{ op: string; data: Record<string, unknown> }> = [];
  const volumes: Array<{ pair: string; data: Record<string, unknown> }> = [];
  const deletes: unknown[] = [];
  const prisma: PrismaLike = {
    coinCard: { findMany: async () => rows },
    coinCardDexVolume: {
      upsert: async (args) => {
        const a = args as {
          where: { cardId_pair: { pair: string } };
          create: Record<string, unknown>;
        };
        volumes.push({ pair: a.where.cardId_pair.pair, data: a.create });
      },
      deleteMany: async (args) => {
        deletes.push((args as { where: unknown }).where);
        return { count: 0 };
      },
    },
    coinCardMarket: {
      findFirst: async () => (existing ? { id: existing } : null),
      create: async (args) => {
        writes.push({ op: "create", data: (args as { data: Record<string, unknown> }).data });
      },
      update: async (args) => {
        writes.push({ op: "update", data: (args as { data: Record<string, unknown> }).data });
      },
    },
  };
  return { prisma, writes, volumes, deletes };
}

describe("isOwnDexMarket", () => {
  it("узнаёт наш обмен и не путает его с чужим пулом", () => {
    expect(isOwnDexMarket({ kind: "DEX", exchangeName: OWN_DEX_NAME })).toBe(true);
    expect(isOwnDexMarket({ kind: "DEX", exchangeName: "Uniswap V3" })).toBe(false);
    expect(isOwnDexMarket({ kind: "CEX", exchangeName: OWN_DEX_NAME })).toBe(false);
  });
});

describe("readOwnDexMarket", () => {
  it("находит стейбловую пару монеты и отдаёт цену в долларах", async () => {
    const r = await readOwnDexMarket({ id: "c1", symbol: "TAL" }, nodeOf([QUOTE_OK, QUOTE_OK]));
    if (r.error) throw new Error(r.error);
    expect(r.fact.pair).toBe("TAL/USDT");
    expect(r.fact.quote).toBe("USDT");
    expect(r.fact.priceUsd).toBeCloseTo(11929.6719, 3);
  });

  it("монета не в реестре обмена — отказ, а не нулевая цена", async () => {
    const r = await readOwnDexMarket({ id: "c1", symbol: "XRP" }, nodeOf([]));
    expect(r).toEqual({ fact: null, error: "pair_not_found" });
  });

  // «Монеты у нас нет» и «торговлю закрыли» — разные ответы обмена: первый
  // норма для большинства карточек, второй означает, что рынок пропал.
  it("закрытая монета отличается от отсутствующей своим кодом", async () => {
    const r = await readOwnDexMarket({ id: "c1", symbol: "TAL" }, closedNode());
    expect(r).toEqual({ fact: null, error: "coin_closed" });
  });

  // У TAL закрыта монета при открытом тикере, у EURE закрыт сам тикер: это
  // разные беды, и разбор 11 декабря показал, что цена у них разная — закрытую
  // монету обмен продолжает торговать обёрткой, закрытый актив не торгует.
  it("закрытый тикер отвечает asset_closed, а не coin_closed", async () => {
    const r = await readOwnDexMarket({ id: "c1", symbol: "EURE" }, closedNode());
    expect(r).toEqual({ fact: null, error: "asset_closed" });
  });

  // Монета без стейбловой пары с обмена не пропадает: рынок наш и настоящий,
  // а цена в долларах через второе наше же число не считается.
  it("у LTC пары только к BTC и ETH — рынок есть, цены нет", async () => {
    const r = await readOwnDexMarket({ id: "c1", symbol: "LTC" }, nodeOf([QUOTE_OK, QUOTE_OK]));
    expect(r).toEqual({
      error: null,
      fact: { pair: "LTC/BTC", quote: "BTC", priceUsd: null, spreadPct: null, markupPct: null },
    });
  });
});

describe("syncOwnDexMarkets", () => {
  it("заводит строку рынка и оставляет объём пустым, а не нулевым", async () => {
    const { prisma, writes } = prismaOf([{ id: "c1", symbol: "TAL" }]);
    const stats = await syncOwnDexMarkets({
      prisma,
      fetchImpl: nodeOf([QUOTE_OK, QUOTE_OK]),
      now: NOW,
    });
    expect(stats.written).toBe(1);
    expect(writes).toHaveLength(1);
    expect(writes[0].op).toBe("create");
    expect(writes[0].data.exchangeName).toBe(OWN_DEX_NAME);
    expect(writes[0].data.pair).toBe("TAL/USDT");
    expect(writes[0].data.volumeUsd24h).toBeNull();
    expect(writes[0].data.confirmedAt).toBe(NOW);
  });

  it("второй прогон обновляет ту же строку, а не плодит рынки", async () => {
    const { prisma, writes } = prismaOf([{ id: "c1", symbol: "TAL" }], "m1");
    await syncOwnDexMarkets({ prisma, fetchImpl: nodeOf([QUOTE_OK, QUOTE_OK]), now: NOW });
    expect(writes).toHaveLength(1);
    expect(writes[0].op).toBe("update");
  });

  it("карточка без пары на обмене проходит молча — это норма, а не сбой", async () => {
    const { prisma, writes } = prismaOf([{ id: "c1", symbol: "XRP" }]);
    const stats = await syncOwnDexMarkets({ prisma, fetchImpl: nodeOf([]), now: NOW });
    expect(stats).toEqual({
      cards: 0,
      written: 0,
      failed: 0,
      closed: 0,
      errors: {},
      volumePairs: 0,
      volumeTraded: 0,
      volumeFailed: 0,
      volumeSkipped: 0,
      volumeReads: 0,
      volumeActive: 0,
      transferCoin: 0,
      transferUsd: 0,
      transferCards: 0,
      transferFailed: 0,
    });
    expect(writes).toHaveLength(0);
  });

  it("сбой связи считается сбоем и не стирает прежнюю цену", async () => {
    const dead: FetchLike = async () => {
      throw new Error("ECONNREFUSED");
    };
    const { prisma, writes } = prismaOf([{ id: "c1", symbol: "TAL" }]);
    const stats = await syncOwnDexMarkets({ prisma, fetchImpl: dead, now: NOW });
    expect(stats.failed).toBe(1);
    expect(stats.errors.rpc_unreachable).toBe(1);
    expect(writes).toHaveLength(0);
  });

  // Живой случай 10 декабря: обмен закрыл торговлю TAL, прогон считал это
  // нормой, и цена карточки простояла двенадцать часов.
  it("закрытая торговля — не сбой и не тишина: строка остаётся без цены", async () => {
    const { prisma, writes } = prismaOf([{ id: "c1", symbol: "TAL" }], "m1");
    const stats = await syncOwnDexMarkets({ prisma, fetchImpl: closedNode(), now: NOW });
    expect(stats.closed).toBe(1);
    expect(stats.failed).toBe(0);
    expect(stats.errors).toEqual({ coin_closed: 1 });
    expect(writes).toHaveLength(1);
    expect(writes[0].op).toBe("update");
    expect(writes[0].data).toMatchObject({
      priceUsd: null,
      volumeUsd24h: null,
      // Подсказка о переносах уходит вместе с числом, которое объясняла.
      transferCoin24h: null,
      confirmedAt: null,
      checkedAt: NOW,
      checkError: "coin_closed",
    });
  });

  it("закрытый актив тоже стирает цену, и своим кодом", async () => {
    const { prisma, writes } = prismaOf([{ id: "c1", symbol: "EURE" }], "m1");
    const stats = await syncOwnDexMarkets({ prisma, fetchImpl: closedNode(), now: NOW });
    expect(stats.closed).toBe(1);
    expect(stats.failed).toBe(0);
    expect(stats.errors).toEqual({ asset_closed: 1 });
    expect(writes[0].data).toMatchObject({ priceUsd: null, checkError: "asset_closed" });
  });

  it("закрытая монета без строки рынка ничего не заводит", async () => {
    const { prisma, writes } = prismaOf([{ id: "c1", symbol: "TAL" }]);
    const stats = await syncOwnDexMarkets({ prisma, fetchImpl: closedNode(), now: NOW });
    expect(stats.closed).toBe(1);
    expect(writes).toHaveLength(0);
  });

  it("открытые монеты того же снимка пишутся как раньше", async () => {
    const { prisma, writes } = prismaOf([{ id: "c2", symbol: "BTC" }]);
    const stats = await syncOwnDexMarkets({
      prisma,
      fetchImpl: closedNode([QUOTE_OK, QUOTE_OK]),
      now: NOW,
    });
    expect(stats.closed).toBe(0);
    expect(stats.written).toBe(1);
    expect(writes[0].data.checkError).toBeNull();
  });
});

describe("dexTradeUrl", () => {
  it("открывает обмен на паре карточки, и получает её монету", () => {
    // Монета карточки — база пары: отдаём котировку, получаем монету.
    expect(dexTradeUrl("TAL/USDT", "TAL", "https://trientes.org")).toBe(
      "https://trientes.org/exchange/#/swap/USDT-TAL",
    );
  });

  it("монета карточки в котировке — порядок обратный", () => {
    expect(dexTradeUrl("BTC/TAL", "TAL", "https://trientes.org")).toBe(
      "https://trientes.org/exchange/#/swap/BTC-TAL",
    );
  });

  it("не пара — остаётся обмен без выбора", () => {
    expect(dexTradeUrl("TAL", "TAL", "https://trientes.org")).toBe("https://trientes.org/exchange/");
  });
});

describe("суточный объём нашего обмена", () => {
  /**
   * Пары TAL из живого списка службы: та, что даёт цену, и две, где TAL стоит
   * котировкой. Живой случай 2 декабря ровно такой — сделки были в `TAL/DOT` и
   * `TRI/TAL`, а в `TAL/USDT` их не было.
   */
  const SERIES = (now: Date) => ({
    "TAL-USDT": CANDLES(now, "TAL/USDT", [0, 0]),
    "TAL-DOT": CANDLES(now, "TAL/DOT", [0.001, 0.002], [17_000, 17_500]),
    "TRI-TAL": CANDLES(now, "TRI/TAL", [100, 200], [0.0001, 0.0002]),
  });

  it("объём строки рынка — сумма по всем парам монеты, а не по одной", async () => {
    const { prisma, writes, volumes } = prismaOf([{ id: "c1", symbol: "TAL" }]);
    const stats = await syncOwnDexMarkets({
      prisma,
      fetchImpl: nodeOf([QUOTE_OK, QUOTE_OK], SERIES(NOW)),
      now: NOW,
      paceMs: 0,
    });
    // TAL базой: 0.001 + 0.002. TAL котировкой: 100 × 0.0001 + 200 × 0.0002.
    const coin = 0.003 + (100 * 0.0001 + 200 * 0.0002);
    expect(stats.volumePairs).toBe(3);
    expect(stats.volumeTraded).toBe(2);
    expect(writes[0].data.volumeUsd24h).toBeCloseTo(coin * 11_929.6719, 3);
    expect(writes[0].data.pair).toBe("TAL/USDT");
    expect(writes[0].data.tradeUrl).toContain("#/swap/USDT-TAL");
    // Разбивка пишется по строке на пару, включая пару без сделок.
    expect(volumes.map((v) => v.pair).sort()).toEqual(["TAL/DOT", "TAL/USDT", "TRI/TAL"]);
    const dot = volumes.find((v) => v.pair === "TAL/DOT");
    expect(dot?.data.side).toBe("base");
    expect(dot?.data.coinVolume).toBeCloseTo(0.003, 10);
    expect(dot?.data.via).toBe("USDT");
    const tri = volumes.find((v) => v.pair === "TRI/TAL");
    expect(tri?.data.side).toBe("quote");
    expect(tri?.data.counter).toBe("TRI");
    const usdt = volumes.find((v) => v.pair === "TAL/USDT");
    expect(usdt?.data.coinVolume).toBe(0);
  });

  it("служба не ответила — прежнее число не трогаем", async () => {
    const { prisma, writes, volumes } = prismaOf([{ id: "c1", symbol: "TAL" }], "m1");
    await syncOwnDexMarkets({ prisma, fetchImpl: nodeOf([QUOTE_OK, QUOTE_OK]), now: NOW });
    expect(writes[0].op).toBe("update");
    expect("volumeUsd24h" in writes[0].data).toBe(false);
    expect(volumes).toHaveLength(0);
  });

  // Неполный обход хуже вчерашнего верного: сумма по части пар занижена, и
  // записать её значило бы заявить, что торгов стало меньше.
  it("одна пара сорвалась — ни суммы, ни разбивки не пишем", async () => {
    const series = SERIES(NOW);
    delete (series as Record<string, unknown>)["TRI-TAL"];
    const broken = nodeOf([QUOTE_OK, QUOTE_OK], series);
    const fetchImpl: FetchLike = async (url, init) => {
      // Список пар обещает три пары, а ряд третьей служба не отдаёт.
      if (!init?.body && String(url).endsWith("/candles")) {
        return new Response(
          JSON.stringify({
            pairs: [
              { key: "TAL-USDT", base: "TAL", quote: "USDT" },
              { key: "TAL-DOT", base: "TAL", quote: "DOT", via: "USDT" },
              { key: "TRI-TAL", base: "TRI", quote: "TAL", via: "USDT" },
            ],
          }),
          { status: 200 },
        );
      }
      return broken(url, init);
    };
    const { prisma, writes, volumes } = prismaOf([{ id: "c1", symbol: "TAL" }], "m1");
    const stats = await syncOwnDexMarkets({ prisma, fetchImpl, now: NOW, paceMs: 0 });
    expect(stats.volumeFailed).toBe(1);
    expect(stats.volumePairs).toBe(0);
    expect("volumeUsd24h" in writes[0].data).toBe(false);
    expect(volumes).toHaveLength(0);
  });

  // Бюджет прогона: пары читаются по одной, предел чужой стороны — 30 запросов
  // в минуту. Обрезанный обход говорит это числом и объём не перезаписывает.
  it("бюджет кончился — остаток пар не спрошен и назван вслух", async () => {
    const { prisma, writes } = prismaOf([{ id: "c1", symbol: "TAL" }], "m1");
    const stats = await syncOwnDexMarkets({
      prisma,
      fetchImpl: nodeOf([QUOTE_OK, QUOTE_OK], SERIES(NOW)),
      now: NOW,
      paceMs: 0,
      maxReads: 1,
    });
    expect(stats.volumeSkipped).toBe(2);
    expect("volumeUsd24h" in writes[0].data).toBe(false);
  });

  // Пара ушла с обмена — её строка уходит с карточки, иначе на витрине остался
  // бы объём пары, которой больше нет.
  it("строки пар, которых больше нет, удаляются", async () => {
    const { prisma, deletes } = prismaOf([{ id: "c1", symbol: "TAL" }]);
    await syncOwnDexMarkets({
      prisma,
      fetchImpl: nodeOf([QUOTE_OK, QUOTE_OK], SERIES(NOW)),
      now: NOW,
      paceMs: 0,
    });
    expect(deletes).toEqual([
      { cardId: "c1", pair: { notIn: ["TAL/USDT", "TAL/DOT", "TRI/TAL"] } },
    ]);
  });
});

/**
 * Переносы монеты между её сетями (слайс FS): обмен TAL ↔ tTAL — расчёт заявки,
 * которого нет ни в одной паре, и в объёме пар его не видно вовсе. Решение
 * владельца 11.12.2026 — он входит в «Объём 24 ч» карточки TAL, и только её.
 */
describe("переносы между сетями в объёме", () => {
  const SERIES = (now: Date) => ({
    "TAL-USDT": CANDLES(now, "TAL/USDT", [0.001, 0.002]),
  });

  const HOUR = 3_600_000;
  const hourStart = (now: Date) => Math.floor(now.getTime() / HOUR) * HOUR;
  const at = (now: Date, hoursAgo: number) => Math.floor((hourStart(now) - hoursAgo * HOUR) / 1000);

  /** Ответ службы заявок по переносам, свежий на текущий час. */
  const transfersBody = (
    now: Date,
    rows: Array<{ t: number; count: number; amount: number; usd: number | null }>,
  ) => ({
    source: "trientes",
    ticker: "TAL",
    interval: "1h",
    fetchedAt: now.getTime(),
    asOf: { block: 935_670, time: hourStart(now) + 60_000 },
    ageS: 13,
    rows,
  });

  /**
   * Та же заглушка узла и свечей, плюс ряд переносов. Запрошенные адреса
   * переносов записываются: «не спрашивали» — такое же утверждение, как
   * «спросили и не получили», и проверять его надо числом.
   */
  function nodeWithTransfers(
    quotes: string[],
    series: Record<string, unknown>,
    transfers: { body?: unknown; status?: number } | null,
    seen: string[],
  ): FetchLike {
    const base = nodeOf(quotes, series);
    return async (url, init) => {
      const path = String(url);
      if (!init?.body && path.includes("/exchange-api/transfers/")) {
        seen.push(path);
        if (!transfers || transfers.status) {
          return new Response(JSON.stringify({ error: "transfers_unavailable" }), {
            status: transfers?.status ?? 503,
          });
        }
        return new Response(JSON.stringify(transfers.body), { status: 200 });
      }
      return base(url, init);
    };
  }

  const pairsUsd = 0.003 * 11_929.6719;

  // Пункт 1 раздела 5: объём = пары + доллары переносов, у числа — подсказка.
  it("доллары переносов прибавляются к объёму пар, а монеты идут в подсказку", async () => {
    const seen: string[] = [];
    const { prisma, writes } = prismaOf([{ id: "c1", symbol: "TAL" }]);
    const stats = await syncOwnDexMarkets({
      prisma,
      fetchImpl: nodeWithTransfers(
        [QUOTE_OK, QUOTE_OK],
        SERIES(NOW),
        {
          body: transfersBody(NOW, [
            { t: at(NOW, 5), count: 2, amount: 40, usd: 50.25 },
            { t: at(NOW, 2), count: 1, amount: 10.5, usd: 0.75 },
          ]),
        },
        seen,
      ),
      now: NOW,
      paceMs: 0,
    });
    expect(seen).toEqual(["https://trientes.org/exchange-api/transfers/TAL/1h"]);
    expect(writes[0].data.volumeUsd24h).toBeCloseTo(pairsUsd + 51, 6);
    expect(writes[0].data.transferCoin24h).toBeCloseTo(50.5, 10);
    expect(stats.transferCards).toBe(1);
    expect(stats.transferFailed).toBe(0);
    expect(stats.transferUsd).toBeCloseTo(51, 6);
    expect(stats.transferCoin).toBeCloseTo(50.5, 10);
  });

  // Пункт 3: отказ службы, кривая форма и час без цены — объём без переносов и
  // без подсказки. Объём пар при этом не прячем: он свой факт.
  it("отказ службы переносов оставляет объём пар и убирает подсказку", async () => {
    for (const transfers of [
      null,
      { status: 404 },
      { body: { source: "other" } },
      {
        body: transfersBody(NOW, [{ t: at(NOW, 3), count: 1, amount: 5, usd: null }]),
      },
    ]) {
      const seen: string[] = [];
      const { prisma, writes } = prismaOf([{ id: "c1", symbol: "TAL" }]);
      const stats = await syncOwnDexMarkets({
        prisma,
        fetchImpl: nodeWithTransfers([QUOTE_OK, QUOTE_OK], SERIES(NOW), transfers, seen),
        now: NOW,
        paceMs: 0,
      });
      expect(seen).toHaveLength(1);
      expect(writes[0].data.volumeUsd24h).toBeCloseTo(pairsUsd, 6);
      expect(writes[0].data.transferCoin24h).toBeNull();
      expect(stats.transferFailed).toBe(1);
      expect(stats.transferCards).toBe(0);
    }
  });

  // Пункт 4: строк в окне нет — переносов не было, прибавлять нечего. Это
  // проверенный ноль, но говорить о нём у числа нечего.
  it("пустое окно переносов объём не меняет и подсказки не даёт", async () => {
    const seen: string[] = [];
    const { prisma, writes } = prismaOf([{ id: "c1", symbol: "TAL" }]);
    const stats = await syncOwnDexMarkets({
      prisma,
      fetchImpl: nodeWithTransfers(
        [QUOTE_OK, QUOTE_OK],
        SERIES(NOW),
        { body: transfersBody(NOW, [{ t: at(NOW, 30), count: 1, amount: 99, usd: 99 }]) },
        seen,
      ),
      now: NOW,
      paceMs: 0,
    });
    expect(writes[0].data.volumeUsd24h).toBeCloseTo(pairsUsd, 6);
    expect(writes[0].data.transferCoin24h).toBeNull();
    expect(stats.transferCards).toBe(1);
    expect(stats.transferCoin).toBe(0);
  });

  // Пункт 5: другие монеты — без изменений, и ряд переносов им не спрашивается.
  it("у чужой монеты переносы не спрашиваются вовсе", async () => {
    const seen: string[] = [];
    const { prisma, writes } = prismaOf([{ id: "c2", symbol: "BTC" }]);
    const stats = await syncOwnDexMarkets({
      prisma,
      fetchImpl: nodeWithTransfers(
        [QUOTE_OK, QUOTE_OK],
        { "BTC-USDT": CANDLES(NOW, "BTC/USDT", [0.5, 0.25]) },
        { body: transfersBody(NOW, [{ t: at(NOW, 2), count: 1, amount: 1000, usd: 1000 }]) },
        seen,
      ),
      now: NOW,
      paceMs: 0,
    });
    expect(seen).toEqual([]);
    expect(stats.transferCards).toBe(0);
    expect(writes[0].data.volumeUsd24h).toBeCloseTo(0.75 * 11_929.6719, 6);
    expect(writes[0].data.transferCoin24h).toBeNull();
  });

  // Нет к чему прибавлять — не спрашиваем: число из одного слагаемого выдавало
  // бы часть за целое, а неполный обход прежние числа не трогает вовсе.
  it("неполный обход пар переносы не читает", async () => {
    const seen: string[] = [];
    const { prisma, writes } = prismaOf([{ id: "c1", symbol: "TAL" }], "m1");
    await syncOwnDexMarkets({
      prisma,
      fetchImpl: nodeWithTransfers(
        [QUOTE_OK, QUOTE_OK],
        SERIES(NOW),
        { body: transfersBody(NOW, [{ t: at(NOW, 2), count: 1, amount: 10, usd: 10 }]) },
        seen,
      ),
      now: NOW,
      paceMs: 0,
      maxReads: 0,
    });
    expect(seen).toEqual([]);
    expect("volumeUsd24h" in writes[0].data).toBe(false);
    expect("transferCoin24h" in writes[0].data).toBe(false);
  });
});
