import { describe, expect, it } from "vitest";
import { INDEX_FRESH_MS, indexStale } from "../src/lib/coin-card-index-age";

const NOW = new Date("2026-12-10T18:00:00.000Z");

describe("indexStale", () => {
  it("свежий индекс ветхим не считается", () => {
    expect(indexStale(new Date(NOW.getTime() - 10 * 60 * 1000), NOW)).toBe(false);
    expect(indexStale(new Date(NOW.getTime() - INDEX_FRESH_MS + 1000), NOW)).toBe(false);
  });

  // Живой случай 10 декабря: цена Taler простояла двенадцать часов после того,
  // как обмен закрыл торговлю монетой.
  it("цену, которой никто не подтверждал полдня, называем последней известной", () => {
    expect(indexStale(new Date(NOW.getTime() - 12 * 60 * 60 * 1000), NOW)).toBe(true);
    expect(indexStale(new Date(NOW.getTime() - INDEX_FRESH_MS - 1000), NOW)).toBe(true);
  });

  it("штампа нет вовсе — это не «свежо»", () => {
    expect(indexStale(null, NOW)).toBe(true);
    expect(indexStale(undefined, NOW)).toBe(true);
    expect(indexStale("не дата", NOW)).toBe(true);
  });

  // Часы машины могли уехать, а снимок прийти секундой раньше нашего `now`:
  // штамп из будущего ветхим не считается (тот же приём, что у табло, AZ).
  it("штамп из будущего ветхим не считается", () => {
    expect(indexStale(new Date(NOW.getTime() + 60 * 1000), NOW)).toBe(false);
  });

  it("строку с датой читаем так же, как Date", () => {
    expect(indexStale(NOW.toISOString(), NOW)).toBe(false);
    expect(indexStale(new Date(NOW.getTime() - 7 * 60 * 60 * 1000).toISOString(), NOW)).toBe(true);
  });
});
