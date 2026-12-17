import { describe, it, expect } from "vitest";
import {
  LINE_POINTS,
  thinSeries,
  roundForLine,
  thinLinePoints,
  thinRowsForList,
  linePath,
} from "@/lib/sparkline-points";

/** Ряд с резким пиком в середине: форму линии держит именно он. */
function seriesWithSpike(n: number, spikeAt: number): number[] {
  return Array.from({ length: n }, (_, i) => (i === spikeAt ? 1000 : 100 + (i % 3)));
}

describe("thinSeries", () => {
  it("возвращает ряд как есть, когда точек не больше потолка", () => {
    const src = [1, 2, 3, 4];
    expect(thinSeries(src, 10)).toEqual(src);
    expect(thinSeries(src, 4)).toEqual(src);
  });

  it("не превышает потолок", () => {
    const src = Array.from({ length: 168 }, (_, i) => i);
    expect(thinSeries(src, 56).length).toBeLessThanOrEqual(56);
  });

  it("выбирает существующие точки, а не усредняет их", () => {
    const src = Array.from({ length: 168 }, (_, i) => i * 3);
    const out = thinSeries(src, 40);
    for (const v of out) expect(src).toContain(v);
  });

  it("сохраняет первую и последнюю точки", () => {
    const src = Array.from({ length: 168 }, (_, i) => i + 7);
    const out = thinSeries(src, 20);
    expect(out[0]).toBe(src[0]);
    expect(out[out.length - 1]).toBe(src[src.length - 1]);
  });

  it("сохраняет резкий пик", () => {
    const src = seriesWithSpike(168, 90);
    expect(thinSeries(src, 40)).toContain(1000);
  });

  it("держит порядок точек", () => {
    const src = Array.from({ length: 168 }, (_, i) => Math.sin(i / 9) * 50 + 100);
    const out = thinSeries(src, 30);
    const idx = out.map((v) => src.indexOf(v));
    for (let i = 1; i < idx.length; i++) expect(idx[i]).toBeGreaterThan(idx[i - 1]);
  });

  it("короткий ряд и пустой не ломают", () => {
    expect(thinSeries([], 56)).toEqual([]);
    expect(thinSeries([5], 56)).toEqual([5]);
    expect(thinSeries([5, 6], 1)).toEqual([5, 6]);
  });

  it("идемпотентна: второй проход тем же потолком ничего не меняет", () => {
    const src = Array.from({ length: 168 }, (_, i) => Math.cos(i / 5) * 20 + 300);
    const once = thinSeries(src, 56);
    expect(thinSeries(once, 56)).toEqual(once);
  });
});

describe("roundForLine", () => {
  it("оставляет шесть значащих цифр", () => {
    expect(roundForLine(47605.06457030865)).toBe(47605.1);
    expect(roundForLine(0.0241512345)).toBe(0.0241512);
    expect(roundForLine(1234567.89)).toBe(1234570);
  });

  it("ноль и отрицательное число не ломают", () => {
    expect(roundForLine(0)).toBe(0);
    expect(roundForLine(-12.3456789)).toBe(-12.3457);
  });

  it("ошибка округления меньше тысячной доли процента", () => {
    for (const v of [47605.06457030865, 0.0241512345, 93211.7777, 3.14159265]) {
      expect(Math.abs(roundForLine(v) - v) / Math.abs(v)).toBeLessThan(1e-5);
    }
  });
});

describe("thinLinePoints", () => {
  it("прореживает и округляет разом", () => {
    const src = Array.from({ length: 168 }, (_, i) => 47605.06457030865 + i);
    const out = thinLinePoints(src);
    expect(out).not.toBeNull();
    expect(out!.length).toBeLessThanOrEqual(LINE_POINTS);
    for (const v of out!) expect(String(v).length).toBeLessThanOrEqual(9);
  });

  it("пустой ряд и один знак линией не рисуются", () => {
    expect(thinLinePoints(null)).toBeNull();
    expect(thinLinePoints([])).toBeNull();
    expect(thinLinePoints([5])).toBeNull();
  });

  it("не выдумывает точек: каждое значение — округлённая точка исходного ряда", () => {
    const src = Array.from({ length: 168 }, (_, i) => Math.sin(i / 7) * 120 + 500);
    const rounded = src.map(roundForLine);
    for (const v of thinLinePoints(src)!) expect(rounded).toContain(v);
  });
});

describe("thinRowsForList", () => {
  const row = {
    id: "bitcoin",
    slug: "bitcoin",
    symbol: "BTC",
    name: "Bitcoin",
    logoUrl: null,
    rank: 1,
    listNo: 1,
    priceUsd: 44950,
    marketCapUsd: 904649871929,
    volume24hUsd: 32452396841,
    circulatingSupply: 20124390.625,
    circulatingCoins: null,
    totalSupply: null,
    maxSupply: null,
    pctChange1h: null,
    pctChange24h: null,
    pctChange7d: null,
    sparkline7d: Array.from({ length: 168 }, (_, i) => 47605.06457030865 + i) as
      | number[]
      | null,
  };

  it("прореживает ряд каждой строки и прочих полей не трогает", () => {
    const [out] = thinRowsForList([row]);
    expect(out.sparkline7d!.length).toBeLessThanOrEqual(LINE_POINTS);
    expect(out.priceUsd).toBe(44950);
    expect(out.symbol).toBe("BTC");
    expect(out.id).toBe("bitcoin");
  });

  it("исходные строки не правит", () => {
    const src = { ...row, sparkline7d: [...row.sparkline7d!] };
    thinRowsForList([src]);
    expect(src.sparkline7d!.length).toBe(168);
  });

  it("строку без ряда оставляет без ряда", () => {
    const [out] = thinRowsForList([{ ...row, sparkline7d: null }]);
    expect(out.sparkline7d).toBeNull();
  });
});

describe("linePath", () => {
  it("рисует путь от первой точки к последней по всей ширине", () => {
    const d = linePath([1, 2, 3], 120, 36);
    expect(d.startsWith("M0,36")).toBe(true);
    expect(d.endsWith("120,0")).toBe(true);
  });

  it("команда L не повторяется у каждой точки", () => {
    const d = linePath([1, 2, 3, 4, 5], 120, 36);
    expect((d.match(/L/g) ?? []).length).toBe(1);
  });

  it("координаты округлены до десятой доли пикселя", () => {
    const d = linePath([1, 1.7777, 3], 120, 36);
    for (const n of d.match(/\d+\.\d+/g) ?? []) {
      expect(n.split(".")[1].length).toBeLessThanOrEqual(1);
    }
  });

  it("ровный ряд рисуется линией по середине, а не делением на ноль", () => {
    const d = linePath([5, 5, 5], 120, 36);
    expect(d.includes("NaN")).toBe(false);
    expect(d.includes("Infinity")).toBe(false);
  });
});
