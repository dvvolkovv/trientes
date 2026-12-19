/**
 * Себестоимость партии и маржа по продаже (слайс HI).
 *
 * Границы, которые держит этот файл:
 * - цена и валюта — пара, и ноль законен («досталось бесплатно» — утверждение, а не
 *   молчание);
 * - маржа считается только внутри одной валюты и **от базы без налога**;
 * - покрытие названо числами строк: иначе маржа читалась бы как полная картина.
 */
import { describe, it, expect } from "vitest";
import {
  COST_MAX,
  addLineToRollup,
  emptyCostRollup,
  lineCost,
  lineMargin,
  lineNet,
  parseUnitCost,
  stockValue,
} from "@/lib/warehouse/cost";

describe("parseUnitCost", () => {
  it("пустая цена — себестоимость не названа", () => {
    expect(parseUnitCost({ unitCost: "", costCurrency: "EUR" })).toEqual({ ok: true, value: null });
    expect(parseUnitCost({ unitCost: null, costCurrency: null })).toEqual({ ok: true, value: null });
  });

  it("цена без валюты — отказ: число неизвестно в чём", () => {
    expect(parseUnitCost({ unitCost: "5", costCurrency: "" })).toEqual({
      ok: false,
      reason: "cost_currency_required",
    });
  });

  it("валюта не из списка — отказ", () => {
    expect(parseUnitCost({ unitCost: "5", costCurrency: "XYZ" })).toEqual({
      ok: false,
      reason: "cost_currency_invalid",
    });
  });

  it("ноль принимается: «досталось бесплатно» — настоящее утверждение", () => {
    expect(parseUnitCost({ unitCost: "0", costCurrency: "EUR" })).toEqual({
      ok: true,
      value: { unitCost: 0, costCurrency: "EUR" },
    });
  });

  it("запятая, пробелы и регистр валюты — не повод отказывать", () => {
    expect(parseUnitCost({ unitCost: " 0,8333 ", costCurrency: " eur " })).toEqual({
      ok: true,
      value: { unitCost: 0.8333, costCurrency: "EUR" },
    });
  });

  it("четыре знака: цена за единицу бывает дробнее копейки", () => {
    const r = parseUnitCost({ unitCost: "0.83335", costCurrency: "EUR" });
    expect(r.ok && r.value?.unitCost).toBe(0.8334);
  });

  it("отрицательная цена и цена выше потолка — отказ", () => {
    expect(parseUnitCost({ unitCost: "-1", costCurrency: "EUR" })).toEqual({ ok: false, reason: "cost_invalid" });
    expect(parseUnitCost({ unitCost: String(COST_MAX + 1), costCurrency: "EUR" })).toEqual({
      ok: false,
      reason: "cost_invalid",
    });
    expect(parseUnitCost({ unitCost: "много", costCurrency: "EUR" })).toEqual({ ok: false, reason: "cost_invalid" });
  });
});

describe("маржа строки", () => {
  const line = { qty: 3, price: 10, taxAmount: 5, unitCost: 4, costCurrency: "EUR" };

  it("себестоимость строки — количество на цену закупки", () => {
    expect(lineCost(line, "EUR")).toBe(12);
  });

  it("выручка строки — без налога: налог в цене не выручка продавца", () => {
    expect(lineNet(line)).toBe(25);
    expect(lineMargin(line, "EUR")).toBe(13);
  });

  it("другая валюта себестоимости — маржа не считается", () => {
    expect(lineCost({ ...line, costCurrency: "USD" }, "EUR")).toBeNull();
    expect(lineMargin({ ...line, costCurrency: "USD" }, "EUR")).toBeNull();
  });

  it("себестоимости нет — маржи нет (а не ноль)", () => {
    expect(lineMargin({ ...line, unitCost: null }, "EUR")).toBeNull();
    expect(lineMargin({ ...line, costCurrency: null }, "EUR")).toBeNull();
  });
});

describe("сводка себестоимости", () => {
  it("покрытие считается строками, несравнимая валюта — своё число", () => {
    const r = emptyCostRollup();
    addLineToRollup(r, { qty: 2, price: 10, taxAmount: 0, unitCost: 6, costCurrency: "EUR" }, "EUR");
    addLineToRollup(r, { qty: 1, price: 10, taxAmount: 0, unitCost: null, costCurrency: null }, "EUR");
    addLineToRollup(r, { qty: 1, price: 10, taxAmount: 0, unitCost: 5, costCurrency: "USD" }, "EUR");
    expect(r).toEqual({ cost: 12, margin: 8, costedLines: 1, lines: 3, mismatchedLines: 1 });
  });

  it("ни одной известной себестоимости — ноль покрытых строк, а не ноль маржи", () => {
    const r = emptyCostRollup();
    addLineToRollup(r, { qty: 1, price: 10, taxAmount: 0, unitCost: null, costCurrency: null }, "EUR");
    expect(r.costedLines).toBe(0);
    expect(r.lines).toBe(1);
  });
});

describe("стоимость остатка", () => {
  it("по валютам раздельно, непокрытое количество названо числом", () => {
    expect(
      stockValue([
        { qty: 10, unitCost: 2, costCurrency: "EUR" },
        { qty: 5, unitCost: 1, costCurrency: "EUR" },
        { qty: 4, unitCost: 3, costCurrency: "USD" },
        { qty: 7, unitCost: null, costCurrency: null },
      ]),
    ).toEqual({
      byCurrency: [
        { currency: "EUR", amount: 25 },
        { currency: "USD", amount: 12 },
      ],
      unknownQty: 7,
    });
  });

  it("нулевой и отрицательный остаток стоимостью не является", () => {
    expect(stockValue([{ qty: 0, unitCost: 5, costCurrency: "EUR" }, { qty: -2, unitCost: null, costCurrency: null }])).toEqual({
      byCurrency: [],
      unknownQty: 0,
    });
  });
});
