import { describe, expect, it } from "vitest";
import {
  RECEIPT_FIELDS,
  rateForActivity,
  rateNeedsReview,
  regimeNeedsReview,
  suggestForCompany,
  taxRateHints,
  validateCountryTax,
  type CountryTaxProfile,
} from "@/lib/tax/country-tax";
import { COUNTRY_TAX_HINTS } from "@/lib/tax/vat";

function profile(over: Partial<CountryTaxProfile> = {}): CountryTaxProfile {
  return {
    taxRates: [
      { percent: 20, activities: [] },
      { percent: 13, activities: ["classes"] },
      { percent: 10, activities: ["food", "lodging"] },
    ],
    taxRegimeSuggested: "VAT",
    taxCurrency: "EUR",
    smallBusinessLimit: 55000,
    smallBusinessNote: null,
    ossLimit: 10000,
    cashRegisterLimit: 15000,
    bookkeeping: "SIMPLE",
    bookkeepingLimit: 700000,
    vatFiling: "QUARTERLY",
    filingNote: null,
    receiptFields: ["sellerName", "sellerTaxNumber"],
    taxReviewedOn: new Date("2026-12-18T00:00:00.000Z"),
    ...over,
  };
}

describe("разбор налоговой части профиля", () => {
  it("принимает ставки, сортирует по убыванию и чистит пустые строки", () => {
    const res = validateCountryTax({
      taxRates: [
        { percent: "10", activities: ["food"] },
        { percent: "", activities: [] },
        { percent: "20", activities: [] },
      ],
      taxRegimeSuggested: "VAT",
      taxCurrency: "eur",
      smallBusinessLimit: "55 000",
      receiptFields: ["sellerName"],
      taxReviewedOn: "2026-12-18",
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.taxRates.map((r) => r.percent)).toEqual([20, 10]);
    expect(res.data.taxCurrency).toBe("EUR");
    expect(res.data.smallBusinessLimit).toBe(55000);
    expect(res.data.taxReviewedOn?.toISOString().slice(0, 10)).toBe("2026-12-18");
  });

  it("отвергает две строки с одной ставкой, чужой вид деятельности и «не знаем» как предложение", () => {
    expect(validateCountryTax({ taxRates: [{ percent: "20" }, { percent: "20" }] })).toEqual({
      ok: false,
      reason: "rate_duplicate",
    });
    expect(validateCountryTax({ taxRates: [{ percent: "20", activities: ["nope"] }] })).toEqual({
      ok: false,
      reason: "activity_invalid",
    });
    expect(validateCountryTax({ taxRegimeSuggested: "UNSPECIFIED" })).toEqual({ ok: false, reason: "regime_invalid" });
  });

  it("отвергает негодные число ставки, порог, валюту, поле чека и дату", () => {
    expect(validateCountryTax({ taxRates: [{ percent: "200" }] }).ok).toBe(false);
    expect(validateCountryTax({ smallBusinessLimit: "много" })).toEqual({ ok: false, reason: "limit_invalid" });
    expect(validateCountryTax({ taxCurrency: "EURO" })).toEqual({ ok: false, reason: "currency_invalid" });
    expect(validateCountryTax({ receiptFields: ["magic"] })).toEqual({ ok: false, reason: "receipt_field_invalid" });
    expect(validateCountryTax({ taxReviewedOn: "18.12.2026" })).toEqual({ ok: false, reason: "tax_reviewed_invalid" });
    expect(validateCountryTax({ bookkeeping: "TRIPLE" })).toEqual({ ok: false, reason: "bookkeeping_invalid" });
    expect(validateCountryTax({ vatFiling: "WEEKLY" })).toEqual({ ok: false, reason: "filing_invalid" });
  });

  it("пустой вход — пустая налоговая часть, а не нули", () => {
    const res = validateCountryTax({});
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data).toMatchObject({
      taxRates: [],
      taxRegimeSuggested: null,
      smallBusinessLimit: null,
      bookkeeping: null,
      vatFiling: null,
      taxReviewedOn: null,
    });
  });
});

describe("подсказки ставок: у числа один автор", () => {
  it("профиль старше реестра в коде", () => {
    const hint = taxRateHints(profile(), "AT");
    expect(hint).toEqual({ rates: [20, 13, 10], source: "profile", checkedOn: "2026-12-18" });
  });

  it("нет профиля — запасной реестр со своей датой", () => {
    const hint = taxRateHints(null, "at");
    expect(hint?.source).toBe("registry");
    expect(hint?.rates).toEqual(COUNTRY_TAX_HINTS.AT.rates);
  });

  it("выключенный профиль и профиль без ставок подсказкой не считаются", () => {
    expect(taxRateHints(profile({ active: false }), "AT")?.source).toBe("registry");
    expect(taxRateHints(profile({ taxRates: [] }), "AT")?.source).toBe("registry");
  });

  it("страна без профиля и без реестра — подсказки нет вовсе", () => {
    expect(taxRateHints(null, "ZZ")).toBeNull();
    expect(taxRateHints(null, null)).toBeNull();
  });
});

describe("предложение компании по её видам деятельности", () => {
  it("вид со своей ставкой берёт её, остальные — общую", () => {
    expect(rateForActivity(profile(), "food")).toBe(10);
    expect(rateForActivity(profile(), "classes")).toBe(13);
    expect(rateForActivity(profile(), "goods")).toBe(20);
  });

  it("порядок реестра, а не порядок выбора владельца", () => {
    const s = suggestForCompany(profile(), ["classes", "goods", "food"]);
    expect(s.activities.map((a) => a.activity)).toEqual(["goods", "services", "classes", "food"].filter((a) => a !== "services"));
    expect(s.regime).toBe("VAT");
    expect(s.unknownActivities).toEqual([]);
  });

  it("вид без ставки и без общей строки — названная нестыковка", () => {
    const s = suggestForCompany(profile({ taxRates: [{ percent: 10, activities: ["food"] }] }), ["goods", "food"]);
    expect(s.activities).toEqual([
      { activity: "goods", percent: null },
      { activity: "food", percent: 10 },
    ]);
    expect(s.unknownActivities).toEqual(["goods"]);
  });

  it("нет налоговой части — экран молчит, а не хвалит", () => {
    const s = suggestForCompany(null, ["goods"]);
    expect(s).toMatchObject({ hasProfile: false, regime: null, generalRate: null, unknownActivities: [] });
  });

  it("выдуманный вид деятельности в предложение не идёт", () => {
    expect(suggestForCompany(profile(), ["goods", "nope"]).activities.map((a) => a.activity)).toEqual(["goods"]);
  });
});

describe("пометка «требует проверки»", () => {
  it("режим сверяется только когда страна его предложила", () => {
    expect(regimeNeedsReview("NOT_VAT", "VAT")).toBe(true);
    expect(regimeNeedsReview("VAT", "VAT")).toBe(false);
    expect(regimeNeedsReview("UNSPECIFIED", "VAT")).toBe(true);
    expect(regimeNeedsReview("UNSPECIFIED", null)).toBe(false);
  });

  it("ставка вне набора страны помечается, пустая и бесподсказочная — нет", () => {
    expect(rateNeedsReview(7, [20, 13, 10])).toBe(true);
    expect(rateNeedsReview(13, [20, 13, 10])).toBe(false);
    expect(rateNeedsReview(null, [20])).toBe(false);
    expect(rateNeedsReview(7, [])).toBe(false);
  });
});

describe("реестр полей чека", () => {
  it("ключи не повторяются", () => {
    expect(new Set(RECEIPT_FIELDS).size).toBe(RECEIPT_FIELDS.length);
  });
});
