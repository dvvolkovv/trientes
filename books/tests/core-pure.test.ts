import { describe, expect, it } from "vitest";
import { buildLines, expandDims, parseDate, type BuildCtx } from "../src/core/journal.js";
import { Dec } from "../src/core/money.js";
import { assetCodeFree, fiatDecimals, isFiat, resolveUnit } from "../src/core/units.js";
import { normGtin, normTrientesId } from "../src/core/wpp.js";
import { UNIVERSAL_CHART } from "../src/core/chart.js";

const acc = (id: string, code: string, unit: string | null = null, postable = true) => ({ id, code, postable, archived: false, unit });
const accounts = [acc("a-cash", "11.01", "EUR"), acc("a-btc", "14.01", "BTC"), acc("a-sales", "41"), acc("a-recv", "16"), acc("g", "1", null, false)];
const ctx = (over: Partial<BuildCtx> = {}): BuildCtx => ({
  baseCurrency: "EUR",
  baseDecimals: 2,
  accountsByCode: new Map(accounts.map((a) => [a.code, a])),
  accountsById: new Map(accounts.map((a) => [a.id, a])),
  money: new Map([["m-btc", { id: "m-btc", accountId: "a-btc", unit: "BTC", archived: false, dimensionId: "desk" }]]),
  unit: (c) => resolveUnit(c, new Map([["BTC", { decimals: 8 }]])),
  rateOf: (u) => (u === "BTC" ? new Dec("90000") : null),
  dims: new Map([
    ["br", { id: "br", kind: "BRANCH" as const, parentId: null, archived: false }],
    ["pt", { id: "pt", kind: "POINT" as const, parentId: "br", archived: false }],
    ["desk", { id: "desk", kind: "CASH_DESK" as const, parentId: "pt", archived: false }],
    ["br2", { id: "br2", kind: "BRANCH" as const, parentId: null, archived: false }],
  ]),
  items: new Set(),
  counterparties: new Set(),
  ...over,
});

describe("единицы", () => {
  it("фиат знает платформа, монету — организация", () => {
    expect(isFiat("EUR")).toBe(true);
    expect(isFiat("XYZ")).toBe(false);
    expect(fiatDecimals("JPY")).toBe(0);
    expect(fiatDecimals("KWD")).toBe(3);
    expect(assetCodeFree("USD")).toBe(false);
    expect(assetCodeFree("USDT.ETH")).toBe(true);
  });
});

describe("коды паспорта", () => {
  it("номер позиции с контрольной цифрой", () => {
    expect(normTrientesId("trp 0000042 2")).toBe("TRP-0000042-2");
    expect(normTrientesId("TRP-0000042-7")).toBeNull();
  });
  it("штрихкод", () => {
    expect(normGtin("4006381333931")).toBe("4006381333931");
    expect(normGtin("4006381333932")).toBeNull();
  });
});

describe("план счетов", () => {
  it("коды и ключи уникальны, родитель существует и того же типа", () => {
    const codes = new Set(UNIVERSAL_CHART.map((r) => r.code));
    expect(codes.size).toBe(UNIVERSAL_CHART.length);
    expect(new Set(UNIVERSAL_CHART.map((r) => r.key)).size).toBe(UNIVERSAL_CHART.length);
    for (const r of UNIVERSAL_CHART) {
      if (!r.parent) continue;
      const p = UNIVERSAL_CHART.find((x) => x.code === r.parent)!;
      expect(p.postable).toBe(false);
      expect(p.type).toBe(r.type);
    }
  });
});

describe("правила проводки", () => {
  it("фиат в валюте учёта: оценка равна сумме", () => {
    const r = buildLines([
      { account: "11.01", side: "D", amount: "120.50" },
      { account: "41", side: "C", amount: "120.50" },
    ], ctx());
    expect(Array.isArray(r)).toBe(true);
    if (Array.isArray(r)) expect(r[0].baseAmount.toString()).toBe("120.5");
  });

  it("монета: курс на дату, аналитики кассы с предками", () => {
    const r = buildLines([
      { moneyAccount: "m-btc", side: "D", amount: "0.0013" },
      { account: "41", side: "C", amount: "117", unit: "EUR" },
    ], ctx());
    expect(Array.isArray(r)).toBe(true);
    if (!Array.isArray(r)) return;
    expect(r[0].unit).toBe("BTC");
    expect(r[0].baseAmount.toString()).toBe("117");
    expect(r[0].dims.map((d) => d.kind).sort()).toEqual(["BRANCH", "CASH_DESK", "POINT"]);
  });

  it("отказы называют строку", () => {
    expect(buildLines([{ account: "11.01", side: "D", amount: "1" }], ctx())).toEqual({ code: "lines_required" });
    const bad = (lines: Parameters<typeof buildLines>[0]) => buildLines(lines, ctx());
    expect(bad([{ account: "1", side: "D", amount: "1" }, { account: "41", side: "C", amount: "1" }])).toMatchObject({ code: "account_group", line: 1 });
    expect(bad([{ account: "11.01", side: "D", amount: "1", unit: "USD" }, { account: "41", side: "C", amount: "1" }])).toMatchObject({ code: "unit_mismatch" });
    expect(bad([{ account: "41", side: "D", amount: "1.001" }, { account: "16", side: "C", amount: "1.001" }])).toMatchObject({ code: "amount_precision" });
    expect(bad([{ account: "16", side: "D", amount: "1", unit: "USD" }, { account: "41", side: "C", amount: "1" }])).toMatchObject({ code: "rate_missing", detail: "USD" });
    expect(bad([{ account: "16", side: "D", amount: "10" }, { account: "41", side: "C", amount: "9.99" }])).toMatchObject({ code: "unbalanced", detail: "0.01" });
    expect(bad([{ account: "16", side: "D", amount: "1", dimensions: ["pt", "br2"] }, { account: "41", side: "C", amount: "1" }])).toMatchObject({ code: "dimension_conflict" });
  });

  it("аналитики шапки ложатся на все строки и спорят с кассой другого филиала", () => {
    const lines = [{ moneyAccount: "m-btc", side: "D" as const, amount: "0.0013" }, { account: "41", side: "C" as const, amount: "117" }];
    const ok = buildLines(lines, ctx(), ["pt"]);
    expect(Array.isArray(ok) && ok[1].dims.map((d) => d.kind).sort()).toEqual(["BRANCH", "POINT"]);
    expect(buildLines(lines, ctx(), ["br2"])).toMatchObject({ code: "dimension_conflict", line: 1 });
  });

  it("явная оценка задаёт курс", () => {
    const r = buildLines([
      { account: "16", side: "D", amount: "100", unit: "USD", baseAmount: "92.37" },
      { account: "41", side: "C", amount: "92.37" },
    ], ctx());
    expect(Array.isArray(r) && r[0].rate.toString()).toBe("0.9237");
  });

  it("дата и аналитики", () => {
    expect(parseDate("2026-02-30")).toBeNull();
    expect(parseDate("2026-12-31")).toBe("2026-12-31");
    expect(expandDims(["nope"], ctx().dims)).toMatchObject({ code: "dimension_unknown" });
  });
});

import { makesCycle, withDescendants } from "../src/core/dimensions.js";
describe("структура: потомки и циклы (KU)", () => {
  const n = [{ id: "b", parentId: null }, { id: "p", parentId: "b" }, { id: "k", parentId: "p" }, { id: "x", parentId: null }];
  it("филиал вместе с точками и кассами", () => {
    expect(withDescendants("b", n).sort()).toEqual(["b", "k", "p"]);
    expect(withDescendants("x", n)).toEqual(["x"]);
  });
  it("нельзя войти в свою же часть", () => {
    expect(makesCycle("b", "k", n)).toBe(true);
    expect(makesCycle("k", "b", n)).toBe(false);
  });
});
