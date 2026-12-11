import { describe, expect, it } from "vitest";
import { providerMarketRow } from "@/lib/coin-card-provider-market";
import type { DeclaredProvider, DeclaredVolume } from "@/lib/coin-card-declared-volume";

const at = new Date("2026-12-11T12:00:00.000Z");
const provider: DeclaredProvider = { name: "Acme Liquidity", url: "https://acme.example", logoUrl: null };
const declared: DeclaredVolume = {
  at,
  legs: [
    { currency: "EUR", amount: 485778521.58 },
    { currency: "USDC", amount: 75828124.91 },
  ],
};

describe("строка провайдера ликвидности", () => {
  it("пара выводится из валюты расчёта, а не из монеты", () => {
    const row = providerMarketRow("tal", declared, provider);
    expect(row?.legs.map((l) => l.pair)).toEqual(["TAL/EUR", "TAL/USDC"]);
  });

  it("порядок валют — тот, в каком их назвали: суммы не складываются и не сортируются", () => {
    const row = providerMarketRow("TAL", declared, provider);
    expect(row?.legs.map((l) => l.currency)).toEqual(["EUR", "USDC"]);
    expect(row?.legs.map((l) => l.amount)).toEqual([485778521.58, 75828124.91]);
    // Итога нет вовсе — сложить EUR с USDC было бы нашим вычислением.
    expect(row && "total" in row).toBe(false);
  });

  it("для узкой колонки таблицы рядом лежит краткая запись", () => {
    const row = providerMarketRow("TAL", declared, provider);
    expect(row?.legs[0]?.compact).toBe("485.78M");
  });

  it("нет провайдера, нет чисел или нет валют — строки нет вовсе", () => {
    expect(providerMarketRow("TAL", declared, null)).toBeNull();
    expect(providerMarketRow("TAL", null, provider)).toBeNull();
    expect(providerMarketRow("TAL", { at, legs: [] }, provider)).toBeNull();
  });

  it("штамп заявления переносится как есть", () => {
    expect(providerMarketRow("TAL", declared, provider)?.at).toEqual(at);
  });
});
