import { describe, expect, it } from "vitest";
import {
  DEX_ACTIVE_TTL_MS,
  DEX_DORMANT_TTL_MS,
  countActive,
  isWindowFresh,
  lastTradeAtOf,
  pairTtlMs,
  parseWindowStore,
  type DexWindowEntry,
} from "@/lib/dex-pair-activity";
import type { DexCandle } from "@/lib/dex-candles";

const candle = (time: number, volume: number): DexCandle => ({
  time,
  open: 1,
  high: 1,
  low: 1,
  close: 1,
  volume,
});

const entry = (p: Partial<DexWindowEntry> = {}): DexWindowEntry => ({
  base: 0,
  quote: 0,
  lastTradeAt: null,
  readAt: 1_000_000,
  ...p,
});

describe("lastTradeAtOf", () => {
  it("берёт последнюю свечу с объёмом, а не последнюю свечу ряда", () => {
    // Служба отдаёт свечу на каждый час, в том числе на час без сделок:
    // «последняя свеча» и «последняя сделка» — разные вещи.
    const cs = [candle(100, 5), candle(200, 0), candle(300, 2), candle(400, 0)];
    expect(lastTradeAtOf(cs)).toBe(300_000);
  });

  it("ни одной сделки за весь ряд — null, а не ноль", () => {
    expect(lastTradeAtOf([candle(100, 0), candle(200, 0)])).toBeNull();
    expect(lastTradeAtOf([])).toBeNull();
  });
});

describe("pairTtlMs", () => {
  it("торговавшая пара спрашивается часто, молчащая — редко", () => {
    expect(pairTtlMs(1_700_000_000_000)).toBe(DEX_ACTIVE_TTL_MS);
    expect(pairTtlMs(null)).toBe(DEX_DORMANT_TTL_MS);
    // Иначе всё теряет смысл: редкий срок у активной пары и есть тот часовой
    // шаг, из-за которого сделка не была видна.
    expect(DEX_ACTIVE_TTL_MS).toBeLessThan(DEX_DORMANT_TTL_MS);
  });
});

describe("isWindowFresh", () => {
  it("активное окно годно две минуты, дальше нет", () => {
    const e = entry({ lastTradeAt: 500, readAt: 1_000_000 });
    expect(isWindowFresh(e, 1_000_000 + 119_000)).toBe(true);
    expect(isWindowFresh(e, 1_000_000 + 121_000)).toBe(false);
  });

  it("молчащее окно годно полчаса — и ровно поэтому прогон дешёвый", () => {
    const e = entry({ readAt: 1_000_000 });
    expect(isWindowFresh(e, 1_000_000 + 29 * 60_000)).toBe(true);
    expect(isWindowFresh(e, 1_000_000 + 31 * 60_000)).toBe(false);
  });

  it("запись из будущего годной не считается: иначе она не обновится никогда", () => {
    expect(isWindowFresh(entry({ readAt: 2_000_000 }), 1_000_000)).toBe(false);
  });
});

describe("parseWindowStore", () => {
  it("читает сохранённую карту", () => {
    const raw = { "TAL-USDC": { base: 1.5, quote: 2, lastTradeAt: 9, readAt: 10 } };
    expect(parseWindowStore(raw)).toEqual(raw);
  });

  it("негодная запись читается как «такой нет», а не чинится догадкой", () => {
    const store = parseWindowStore({
      ok: { base: 1, quote: 1, lastTradeAt: null, readAt: 10 },
      noRead: { base: 1, quote: 1, lastTradeAt: null },
      negative: { base: -1, quote: 1, lastTradeAt: null, readAt: 10 },
      badTrade: { base: 1, quote: 1, lastTradeAt: "вчера", readAt: 10 },
      notObject: 5,
    });
    expect(Object.keys(store)).toEqual(["ok"]);
  });

  it("мусор вместо карты — пустая карта, а не падение", () => {
    expect(parseWindowStore(null)).toEqual({});
    expect(parseWindowStore([1, 2])).toEqual({});
    expect(parseWindowStore("нет")).toEqual({});
  });
});

describe("countActive", () => {
  it("считает пары, у которых сделки были", () => {
    expect(
      countActive({
        a: entry({ lastTradeAt: 1 }),
        b: entry(),
        c: entry({ lastTradeAt: 2 }),
      }),
    ).toBe(2);
  });
});
