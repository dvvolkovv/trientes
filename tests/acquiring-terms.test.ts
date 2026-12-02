import { describe, expect, it } from "vitest";
import { fetchAcquiringTerms, parseAcquiringTerms } from "@/lib/pay-link/terms";

// Живой ответ службы 2 декабря 2026, сокращённый.
const LIVE = {
  fee_ppm: 10000,
  coins: [
    { coin: 0, symbol: "BTC", network: "bitcoin", signs: false },
    { coin: 2, symbol: "USDT", network: "ethereum", signs: true },
    { coin: 13, symbol: "USDT", network: "bnb", signs: true },
    { coin: 16, symbol: "USDT", network: "tron", signs: true },
    { coin: 9, symbol: "TAL", network: "taler", signs: true },
  ],
};

describe("разбор условий эквайринга", () => {
  it("монета в трёх сетях — одна строка с тремя сетями", () => {
    const terms = parseAcquiringTerms(LIVE);
    expect(terms?.coins.map((c) => c.symbol)).toEqual(["BTC", "USDT", "TAL"]);
    expect(terms?.coins[1].networks).toEqual(["bnb", "ethereum", "tron"]);
    expect(terms?.feePpm).toBe(10000);
  });

  it("порядок службы сохраняется — своего поверх него не заводим", () => {
    expect(parseAcquiringTerms(LIVE)?.coins[0].symbol).toBe("BTC");
  });

  it("пустой список ответом не считается: это смена формы, а не отмена монет", () => {
    expect(parseAcquiringTerms({ fee_ppm: 1, coins: [] })).toBeNull();
  });

  it("ответ не той формы — не ответ", () => {
    expect(parseAcquiringTerms(null)).toBeNull();
    expect(parseAcquiringTerms({})).toBeNull();
    expect(parseAcquiringTerms({ coins: "BTC" })).toBeNull();
  });

  it("негодная строка выбрасывается, годные остаются", () => {
    const terms = parseAcquiringTerms({
      coins: [{ symbol: "ЛОЛ", network: "x" }, { symbol: "btc", network: "bitcoin" }, { symbol: 5 }],
    });
    expect(terms?.coins).toEqual([{ symbol: "BTC", networks: ["bitcoin"] }]);
  });

  it("монета без сети остаётся монетой: сеть — уточнение, а не условие", () => {
    expect(parseAcquiringTerms({ coins: [{ symbol: "BTC" }] })?.coins).toEqual([
      { symbol: "BTC", networks: [] },
    ]);
  });

  it("доля службы без числа — пусто, а не ноль", () => {
    expect(parseAcquiringTerms({ coins: [{ symbol: "BTC", network: "bitcoin" }] })?.feePpm).toBeNull();
  });
});

describe("запрос к службе", () => {
  const ok = (body: unknown): typeof fetch =>
    (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;

  it("читает живой ответ", async () => {
    const terms = await fetchAcquiringTerms({ fetchImpl: ok(LIVE) });
    expect(terms?.coins.length).toBe(3);
  });

  it("молчание и отказ — `null`, а не пустой список", async () => {
    const down = (async () => {
      throw new Error("down");
    }) as unknown as typeof fetch;
    expect(await fetchAcquiringTerms({ fetchImpl: down })).toBeNull();
    const five = (async () => new Response("", { status: 503 })) as unknown as typeof fetch;
    expect(await fetchAcquiringTerms({ fetchImpl: five })).toBeNull();
  });

  it("не-JSON в ответе не роняет", async () => {
    const html = (async () => new Response("<html>", { status: 200 })) as unknown as typeof fetch;
    expect(await fetchAcquiringTerms({ fetchImpl: html })).toBeNull();
  });
});
