import { describe, expect, it, vi } from "vitest";

import { CgHttpError } from "@/lib/coingecko-http";
import { pickExchangesToRead, syncCgExchangeDetails } from "@/lib/sync/cg-exchange-details";

/**
 * Прогон подробностей бирж. Его смысл — снять дозаказ с платной службы: числа
 * биржи, заведённой CoinGecko, читает CoinGecko, и платить за них на пути
 * посетителя больше незачем.
 */
describe("pickExchangesToRead", () => {
  const row = (id: string, detailsFetchedAt: string | null, pairsCount: number | null = 100) => ({
    id,
    pairsCount,
    detailsFetchedAt: detailsFetchedAt === null ? null : new Date(detailsFetchedAt),
  });

  it("сперва те, кого не спрашивали, потом по давности своего штампа", () => {
    const picked = pickExchangesToRead(
      [row("asked-today", "2026-12-02T00:00:00Z"), row("never", null), row("asked-long-ago", "2026-06-01T00:00:00Z")],
      3,
    );
    expect(picked).toEqual(["never", "asked-long-ago", "asked-today"]);
  });

  it("круг ровный: биржа, о числах которой служба молчит, не крутится в голове очереди", () => {
    // Штамп ставится в любом исходе, поэтому «пустая» биржа уходит в хвост
    // наравне со всеми — иначе она съедала бы бюджет каждого прогона, а биржи с
    // ветхими числами не обновлялись бы никогда.
    const picked = pickExchangesToRead(
      [row("empty-but-asked", "2026-12-02T10:00:00Z"), row("has-numbers-stale", "2026-11-01T00:00:00Z")],
      1,
    );
    expect(picked).toEqual(["has-numbers-stale"]);
  });

  it("спросили и чисел не дали — возвращаемся не раньше недели", () => {
    // Таких строк 139 из 542: 47 помечены CoinGecko, но она их уже не знает, и
    // ещё 92 — чужого каталога. Спрашивай их каждый круг — четверть бюджета
    // уходила бы впустую каждые сутки.
    const picked = pickExchangesToRead(
      [row("empty-asked-yesterday", "2026-12-01T00:00:00Z", null), row("has-numbers", "2026-11-25T00:00:00Z", 50)],
      5,
      new Date("2026-12-02T12:00:00Z"),
    );
    expect(picked).toEqual(["has-numbers"]);
  });

  it("пустая строка, спрошенная давно, в круг возвращается", () => {
    const picked = pickExchangesToRead(
      [row("empty-asked-long-ago", "2026-11-20T00:00:00Z", null)],
      5,
      new Date("2026-12-02T12:00:00Z"),
    );
    expect(picked).toEqual(["empty-asked-long-ago"]);
  });

  it("потолок прогона соблюдается, а бюджет нулевой не читает ничего", () => {
    const rows = [row("a", null), row("b", "2026-01-02T00:00:00Z")];
    expect(pickExchangesToRead(rows, 1)).toEqual(["a"]);
    expect(pickExchangesToRead(rows, 0)).toEqual([]);
  });
});

const detail = {
  name: "Binance",
  pairsCount: 1379,
  currencies: 535,
  markets: [
    {
      pair: "BTC/USDT",
      baseSymbol: "BTC",
      quoteSymbol: "USDT",
      priceUsd: 91010,
      volumeUsd24h: 109_212_000,
      outlier: false,
      marketUrl: "https://binance.com/trade",
      lastTradedAt: new Date("2026-12-02T20:00:00Z"),
    },
  ],
};

function fakePrisma(rows: { id: string; pairsCount: number | null; detailsFetchedAt: Date | null }[]) {
  const updates: { id: string; data: Record<string, unknown> }[] = [];
  const markets: { id: string; data: Record<string, unknown> }[] = [];
  return {
    updates,
    markets,
    prisma: {
      exchange: {
        findMany: vi.fn(async () => rows),
        update: vi.fn(async ({ where, data }: any) => {
          updates.push({ id: where.id, data });
          return {};
        }),
      },
      exchangeMarket: {
        upsert: vi.fn(async ({ where, update }: any) => {
          markets.push({ id: where.id, data: update });
          return {};
        }),
      },
    },
  };
}

const now = new Date(Date.UTC(2026, 11, 2, 21, 0, 0));

describe("syncCgExchangeDetails", () => {
  it("пишет пары, монеты и штамп выборки, но не объём", async () => {
    const f = fakePrisma([{ id: "binance", pairsCount: null, detailsFetchedAt: new Date("2026-01-01") }]);
    const res = await syncCgExchangeDetails({
      prisma: f.prisma as never,
      fetchDetail: async () => detail,
      budget: 5,
      now,
    });

    expect(res).toMatchObject({ read: 1, written: 1, failed: 0, marketsUpserted: 1 });
    expect(f.updates[0].data).toMatchObject({ pairsCount: 1379, currencies: 535 });
    // Свой штамп прогона; `fetchedAt` ведёт список бирж, и этот прогон его не трогает.
    expect(f.updates[0].data.detailsFetchedAt).toBeInstanceOf(Date);
    expect(f.updates[0].data).not.toHaveProperty("fetchedAt");
    expect(f.updates[0].data.marketsFetchedAt).toBeInstanceOf(Date);
    // Объём пишет список бирж: у числа один автор.
    expect(f.updates[0].data).not.toHaveProperty("volume24hUsd");
    expect(f.updates[0].data).not.toHaveProperty("volume24hBtc");
    expect(f.markets[0].id).toBe("binance:BTC:USDT:spot");
  });

  it("служба молчит — строку не трогаем: прежние числа лучше пустых", async () => {
    const f = fakePrisma([{ id: "gate", pairsCount: null, detailsFetchedAt: new Date("2026-01-01") }]);
    const res = await syncCgExchangeDetails({
      prisma: f.prisma as never,
      fetchDetail: async () => null,
      budget: 5,
      now,
    });
    // Числа не трогаем — прежние лучше пустых, — но штамп ставим: мы спросили.
    expect(res).toMatchObject({ read: 1, written: 0, failed: 1 });
    expect(f.updates[0].data).toEqual({ detailsFetchedAt: now });
  });

  it("служба не знает биржу — штампуем выборку и больше ею не давимся", async () => {
    const f = fakePrisma([{ id: "gone", pairsCount: null, detailsFetchedAt: new Date("2026-01-01") }]);
    const res = await syncCgExchangeDetails({
      prisma: f.prisma as never,
      fetchDetail: async () => {
        throw new CgHttpError(404, "/exchanges/gone", '{"error":"exchange not found"}');
      },
      budget: 5,
      now,
    });
    // 404 — приговор каталога, а не сбой связи (прецедент BJ). Числа не трогаем,
    // но штамп ставим: иначе такая строка вечно стоит в голове очереди и съедает
    // бюджет прогона (живой прогон 2 декабря: первые пять выбранных — мертвецы).
    expect(res).toMatchObject({ read: 1, written: 0, unknown: 1, failed: 0 });
    expect(f.updates[0].data).toEqual({ detailsFetchedAt: now });
  });

  it("сбой одной биржи обход не роняет", async () => {
    const f = fakePrisma([
      { id: "a", pairsCount: null, detailsFetchedAt: new Date("2026-01-01") },
      { id: "b", pairsCount: null, detailsFetchedAt: new Date("2026-01-02") },
    ]);
    const res = await syncCgExchangeDetails({
      prisma: f.prisma as never,
      fetchDetail: async (id: string) => {
        if (id === "a") throw new Error("429");
        return detail;
      },
      budget: 5,
      now,
    });
    expect(res).toMatchObject({ read: 2, written: 1, failed: 1 });
  });

  it("нулевой бюджет — ни одного запроса наружу", async () => {
    const f = fakePrisma([{ id: "a", pairsCount: null, detailsFetchedAt: new Date("2026-01-01") }]);
    const fetchDetail = vi.fn(async () => detail);
    const res = await syncCgExchangeDetails({ prisma: f.prisma as never, fetchDetail, budget: 0, now });
    expect(fetchDetail).not.toHaveBeenCalled();
    expect(res).toMatchObject({ read: 0, written: 0 });
  });

  it("тикеров нет — пары не стираем и штамп рынков не ставим", async () => {
    const f = fakePrisma([{ id: "quiet", pairsCount: null, detailsFetchedAt: new Date("2026-01-01") }]);
    await syncCgExchangeDetails({
      prisma: f.prisma as never,
      fetchDetail: async () => ({ ...detail, markets: [] }),
      budget: 5,
      now,
    });
    expect(f.markets).toHaveLength(0);
    expect(f.updates[0].data).not.toHaveProperty("marketsFetchedAt");
    expect(f.updates[0].data).toMatchObject({ pairsCount: 1379 });
  });
});
