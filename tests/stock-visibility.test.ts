import { describe, expect, it } from "vitest";
import {
  mergeStockViews,
  parseStockVisibility,
  stockView,
  STOCK_VISIBILITIES,
} from "@/lib/products/stock-visibility";
import { validateOffer } from "@/lib/products/offers-rules";
import { parsePolicy } from "@/lib/policies/settings";
import { emptyOfferInput, offerInputFromRow, parseOfferPatch } from "@/lib/products/offer-api";

const base = { visibility: "BANDS" as const, lowQty: null, qty: 7, service: false };

describe("stockView (ТЗ WPP раздел 7, слайс EX)", () => {
  it("у услуги наличия нет вовсе — это не «скрыто»", () => {
    expect(stockView({ ...base, service: true })).toEqual({ kind: "none" });
    // И даже при точном числе: у занятия по записи остатка не бывает.
    expect(stockView({ ...base, visibility: "EXACT", service: true })).toEqual({ kind: "none" });
  });

  it("полоса без порога знает два состояния, с порогом — три", () => {
    expect(stockView(base)).toEqual({ kind: "band", band: "in" });
    expect(stockView({ ...base, lowQty: 10 })).toEqual({ kind: "band", band: "low" });
    expect(stockView({ ...base, lowQty: 7 })).toEqual({ kind: "band", band: "low" });
    expect(stockView({ ...base, lowQty: 6 })).toEqual({ kind: "band", band: "in" });
  });

  it("точное число — только при EXACT", () => {
    expect(stockView({ ...base, visibility: "EXACT" })).toEqual({ kind: "exact", qty: 7 });
    expect(stockView({ ...base, visibility: "EXACT", lowQty: 10 })).toEqual({ kind: "exact", qty: 7 });
  });

  it("скрытое остаётся скрытым и при нуле: иначе «нет в наличии» выдало бы остаток", () => {
    expect(stockView({ ...base, visibility: "HIDDEN" })).toEqual({ kind: "hidden" });
    expect(stockView({ ...base, visibility: "HIDDEN", qty: 0 })).toEqual({ kind: "hidden" });
  });

  it("ноль и минус числом не показываются никогда: минус это след незаписанного прихода", () => {
    expect(stockView({ ...base, visibility: "EXACT", qty: 0 })).toEqual({ kind: "band", band: "out" });
    expect(stockView({ ...base, visibility: "EXACT", qty: -3 })).toEqual({ kind: "band", band: "out" });
    expect(stockView({ ...base, qty: null })).toEqual({ kind: "band", band: "out" });
  });
});

describe("parseStockVisibility", () => {
  it("пусто — умолчание BANDS, то есть прежнее поведение", () => {
    expect(parseStockVisibility("", "")).toEqual({ ok: true, value: { visibility: "BANDS", lowQty: null } });
    expect(parseStockVisibility(null, null)).toEqual({ ok: true, value: { visibility: "BANDS", lowQty: null } });
  });

  it("негодный уровень и негодный порог отвергаются своими словами", () => {
    expect(parseStockVisibility("SOMETIMES", "")).toEqual({ ok: false, reason: "stock_visibility_invalid" });
    expect(parseStockVisibility("BANDS", "много")).toEqual({ ok: false, reason: "stock_low_invalid" });
    expect(parseStockVisibility("BANDS", "0")).toEqual({ ok: false, reason: "stock_low_invalid" });
    expect(parseStockVisibility("BANDS", "-2")).toEqual({ ok: false, reason: "stock_low_invalid" });
  });

  it("порог сохраняется и при других уровнях: продавец переключит уровень обратно", () => {
    expect(parseStockVisibility("EXACT", "5")).toEqual({ ok: true, value: { visibility: "EXACT", lowQty: 5 } });
    expect(parseStockVisibility("BANDS", "2,5")).toEqual({ ok: true, value: { visibility: "BANDS", lowQty: 2.5 } });
  });
});

describe("mergeStockViews (две полки одной точки)", () => {
  it("числа складываются, полоса берётся сильнейшая", () => {
    expect(mergeStockViews({ kind: "exact", qty: 2 }, { kind: "exact", qty: 5 })).toEqual({ kind: "exact", qty: 7 });
    expect(mergeStockViews({ kind: "band", band: "out" }, { kind: "band", band: "low" })).toEqual({
      kind: "band",
      band: "low",
    });
    expect(mergeStockViews({ kind: "band", band: "in" }, { kind: "band", band: "low" })).toEqual({
      kind: "band",
      band: "in",
    });
  });

  it("«не знаю» уступает тому, кто что-то утверждает", () => {
    expect(mergeStockViews({ kind: "hidden" }, { kind: "band", band: "in" })).toEqual({ kind: "band", band: "in" });
    expect(mergeStockViews({ kind: "none" }, { kind: "exact", qty: 1 })).toEqual({ kind: "exact", qty: 1 });
  });
});

const offerInput = {
  price: "10",
  currency: "EUR",
  unit: "pcs",
  cashbackPercent: "",
  onlineUrl: null,
  saleRules: null,
};

describe("видимость в предложении", () => {
  it("умолчание предложения — полоса, без порога", () => {
    const v = validateOffer(offerInput);
    expect(v.ok && v.value.stockVisibility).toBe("BANDS");
    expect(v.ok && v.value.stockLowQty).toBe(null);
  });

  it("негодный уровень отвергает запись предложения целиком", () => {
    const v = validateOffer({ ...offerInput, stockVisibility: "MAYBE" });
    expect(v).toEqual({ ok: false, reason: "stock_visibility_invalid" });
  });

  it("уровень и порог доходят до значения", () => {
    const v = validateOffer({ ...offerInput, stockVisibility: "EXACT", stockLowQty: "3" });
    expect(v.ok && v.value.stockVisibility).toBe("EXACT");
    expect(v.ok && v.value.stockLowQty).toBe(3);
  });
});

describe("частичная запись через API (слайс EN)", () => {
  it("PUT без полей видимости её не сбрасывает", () => {
    const row = {
      ...(emptyOfferInput() as unknown as Record<string, unknown>),
      price: "10",
      currency: "EUR",
      unit: "pcs",
      cashbackPercent: null,
      taxPercent: null,
      saleRules: null,
      onlineUrl: null,
      passVisits: null,
      passValidDays: null,
      passAppliesToProductId: null,
      livePlatform: null,
      livePlatformCustom: null,
      liveUrl: null,
      liveOpensMin: null,
      cancelCutoffHours: null,
      cancelPolicy: null,
      courseAccessDays: null,
      courseDeviceLimit: null,
      sellCountries: [],
      sellChannels: ["OFFLINE"],
      warrantyMonths: null,
      warrantyTerms: null,
      returnDays: null,
      returnPolicy: null,
      providerCancelTerms: null,
      shareSalesWithOwner: false,
      priceMode: "FIXED",
      negotiateMinPrice: null,
      negotiateReplyHours: null,
      negotiateFromQty: null,
      priceTiers: [],
      stockVisibility: "EXACT",
      stockLowQty: "4",
    };
    const input = offerInputFromRow(row as never);
    expect(input.stockVisibility).toBe("EXACT");
    expect(input.stockLowQty).toBe("4");
  });

  it("поля видимости API принимает, незнакомое имя — отказ", () => {
    const ok = parseOfferPatch({ stock_visibility: "hidden", stock_low_qty: "5" });
    expect(ok.ok && ok.patch.offer.stockVisibility).toBe("HIDDEN");
    expect(ok.ok && ok.patch.offer.stockLowQty).toBe("5");
    expect(parseOfferPatch({ stock_level: "hidden" })).toEqual({
      ok: false,
      reason: "field_invalid",
      field: "stock_level",
    });
  });
});

describe("умолчание в политике паспорта (слайс ES)", () => {
  it("уровень и порог принимаются, негодное отвергается своими словами", () => {
    const ok = parsePolicy({ name: "Склад", settings: { stockVisibility: "EXACT", stockLowQty: "5" } });
    expect(ok.ok && ok.value.settings.stockVisibility).toBe("EXACT");
    expect(ok.ok && ok.value.settings.stockLowQty).toBe(5);
    expect(parsePolicy({ name: "x", settings: { stockVisibility: "OPEN" } })).toEqual({
      ok: false,
      reason: "stock_visibility_invalid",
    });
  });

  it("предела видимости у политики нет: это не обещание деньгами", () => {
    // Поля `stockVisibilityMin/Max` не существует по замыслу — сколько своего товара
    // раскрывать покупателю, решает продавец, а не производитель.
    const ok = parsePolicy({ name: "x", settings: { stockVisibility: "HIDDEN" } });
    expect(ok.ok && Object.keys(ok.value.settings)).toEqual(["stockVisibility"]);
  });
});

describe("слова", () => {
  it("у каждой единицы предложения есть короткая форма: «Осталось: 11 штука» не согласуется", async () => {
    const en = (await import("../messages/en.json")).default as unknown as Record<string, unknown>;
    const short = (en.products as Record<string, Record<string, Record<string, string>>>).stock.unit;
    const { OFFER_UNITS } = await import("@/lib/products/offers-rules");
    for (const unit of OFFER_UNITS) expect(short[unit], unit).toBeTruthy();
    expect(Object.keys(short).sort()).toEqual([...OFFER_UNITS].sort());
  });

  it("у каждого уровня есть название и подсказка, и лишних строк нет", async () => {
    const en = (await import("../messages/en.json")).default as unknown as Record<string, unknown>;
    const stock = (en.offers as Record<string, Record<string, { name: string; hint: string }>>).stock;
    for (const level of STOCK_VISIBILITIES) {
      expect(stock[level]?.name, level).toBeTruthy();
      expect(stock[level]?.hint, level).toBeTruthy();
    }
    const levels = Object.keys(stock).filter((k) => k === k.toUpperCase());
    expect(levels.sort()).toEqual([...STOCK_VISIBILITIES].sort());
  });
});
