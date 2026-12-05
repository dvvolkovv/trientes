import { describe, expect, it } from "vitest";
import {
  COUNTRY_TAX_HINTS,
  TAX_REGIMES,
  countryTaxHint,
  effectiveTaxPercent,
  lineTax,
  parseTaxPercent,
  splitGross,
  taxSummary,
} from "@/lib/tax/vat";

describe("разбор ставки", () => {
  it("принимает число с одним знаком после запятой и запятую наравне с точкой", () => {
    expect(parseTaxPercent("20")).toEqual({ ok: true, value: 20 });
    expect(parseTaxPercent("13,5")).toEqual({ ok: true, value: 13.5 });
    expect(parseTaxPercent(" 8.1 ")).toEqual({ ok: true, value: 8.1 });
    expect(parseTaxPercent("0")).toEqual({ ok: true, value: 0 });
  });

  it("пусто — это «ставки нет», а не ноль", () => {
    expect(parseTaxPercent("")).toEqual({ ok: true, value: null });
    expect(parseTaxPercent("   ")).toEqual({ ok: true, value: null });
    expect(parseTaxPercent(null)).toEqual({ ok: true, value: null });
  });

  it("отвергает отрицательную, сотню и больше, два знака и мусор", () => {
    expect(parseTaxPercent("-1").ok).toBe(false);
    expect(parseTaxPercent("100").ok).toBe(false);
    expect(parseTaxPercent("20.25").ok).toBe(false);
    expect(parseTaxPercent("двадцать").ok).toBe(false);
    // 2000 вместо 20,00 — та же опечатка, от которой охраняет ставка кэшбэка в BC.
    expect(parseTaxPercent("2000").ok).toBe(false);
  });
});

describe("выделение налога из цены с налогом", () => {
  it("считает налог внутри суммы, а не сверху", () => {
    // 120 с НДС 20 % = база 100 + налог 20. Добавь налог сверху — покупатель заплатил бы
    // 144, то есть витрина перестала бы быть обещанием.
    expect(splitGross(120, 20)).toEqual({ net: 100, tax: 20 });
    expect(splitGross(100, 20)).toEqual({ net: 83.33, tax: 16.67 });
    expect(splitGross(109, 9)).toEqual({ net: 100, tax: 9 });
  });

  it("ставка 0 даёт нулевой налог и базу, равную сумме", () => {
    expect(splitGross(50, 0)).toEqual({ net: 50, tax: 0 });
  });

  it("база и налог всегда складываются в исходную сумму", () => {
    for (const gross of [0.01, 0.05, 1, 7.77, 19.99, 123.45, 9999.99]) {
      for (const rate of [5, 9, 10, 13, 13.5, 19, 20, 21, 25.5, 27]) {
        const { net, tax } = splitGross(gross, rate);
        expect(net + tax).toBeCloseTo(gross, 2);
      }
    }
  });
});

describe("режим предприятия сильнее ставки позиции", () => {
  it("у неплательщика налога нет вовсе, даже при живой ставке предложения", () => {
    expect(effectiveTaxPercent(20, "NOT_VAT")).toBeNull();
    expect(lineTax(120, 20, "NOT_VAT")).toEqual({ percent: null, tax: 0, net: 120 });
  });

  it("при неназванном режиме налог не считается: мы не знаем", () => {
    expect(effectiveTaxPercent(20, "UNSPECIFIED")).toBeNull();
    expect(lineTax(120, 20, "UNSPECIFIED")).toEqual({ percent: null, tax: 0, net: 120 });
  });

  it("у плательщика считается по ставке строки; пустая ставка остаётся пустой", () => {
    expect(effectiveTaxPercent(20, "VAT")).toBe(20);
    expect(effectiveTaxPercent(null, "VAT")).toBeNull();
    expect(lineTax(120, 20, "VAT")).toEqual({ percent: 20, tax: 20, net: 100 });
    expect(lineTax(120, null, "VAT")).toEqual({ percent: null, tax: 0, net: 120 });
  });
});

describe("сводка чека по ставкам", () => {
  const lines = [
    { sum: 120, taxPercent: 20 },
    { sum: 60, taxPercent: 20 },
    { sum: 109, taxPercent: 9 },
    { sum: 40, taxPercent: null },
  ];

  it("группирует по ставке и сходится со суммой строк", () => {
    const s = taxSummary(lines, "VAT");
    expect(s.taxTotal).toBe(39); // 20 + 10 + 9
    expect(s.net).toBe(290); // 329 − 39
    expect(s.gross).toBe(329);
    expect(s.byRate).toEqual([
      { percent: 20, gross: 180, net: 150, tax: 30 },
      { percent: 9, gross: 109, net: 100, tax: 9 },
    ]);
    // Строка без ставки в разбивку не попадает, но в итог суммы входит.
    expect(s.untaxedGross).toBe(40);
  });

  it("у неплательщика сводка пуста, а сумма цела", () => {
    const s = taxSummary(lines, "NOT_VAT");
    expect(s.taxTotal).toBe(0);
    expect(s.byRate).toEqual([]);
    expect(s.gross).toBe(329);
    expect(s.net).toBe(329);
  });

  it("ставки идут по убыванию: стандартная первой, как в документе", () => {
    const s = taxSummary(
      [
        { sum: 105, taxPercent: 5 },
        { sum: 120, taxPercent: 20 },
        { sum: 110, taxPercent: 10 },
      ],
      "VAT",
    );
    expect(s.byRate.map((r) => r.percent)).toEqual([20, 10, 5]);
  });
});

describe("подсказки ставок по странам", () => {
  it("у каждой страны непустой список и штамп проверки", () => {
    for (const [code, hint] of Object.entries(COUNTRY_TAX_HINTS)) {
      expect(code).toMatch(/^[A-Z]{2}$/);
      expect(hint.rates.length).toBeGreaterThan(0);
      expect(hint.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      // Стандартная ставка идёт первой, остальные ниже неё.
      expect(hint.rates[0]).toBe(Math.max(...hint.rates));
      for (const r of hint.rates) expect(parseTaxPercent(String(r)).ok).toBe(true);
    }
  });

  it("страна читается в любом написании, незнакомая не угадывается", () => {
    expect(countryTaxHint("at")?.rates[0]).toBe(20);
    expect(countryTaxHint("AT")?.rates[0]).toBe(20);
    expect(countryTaxHint("Austria")).toBeNull();
    expect(countryTaxHint(null)).toBeNull();
  });

  it("режимов ровно три и неназванный первый — он же умолчание", () => {
    expect(TAX_REGIMES).toEqual(["UNSPECIFIED", "VAT", "NOT_VAT"]);
  });
});
