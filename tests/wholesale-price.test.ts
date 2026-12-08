import { describe, expect, it } from "vitest";
import {
  canAccept,
  canMove,
  DISCOUNT_MAX,
  MAX_WHOLESALE_ROWS,
  parseRrp,
  parseWholesaleInput,
  resolveWholesale,
  rowApplies,
  specificity,
  type WholesaleRow,
} from "@/lib/products/wholesale";

const at = new Date("2026-12-08T12:00:00.000Z");

function row(over: Partial<WholesaleRow> & { id: string }): WholesaleRow {
  return {
    scope: "ALL",
    buyerCompanyId: null,
    country: null,
    minQty: 0,
    price: null,
    currency: null,
    discountPercent: null,
    unit: "pcs",
    validFrom: null,
    validTo: null,
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
    ...over,
  };
}

const ctx = { buyerCompanyId: "buyer", isDealer: false, country: "AT", qty: 10, at };

describe("какая строка прайса применима", () => {
  it("порог объёма выше запрошенного количества не применяется", () => {
    expect(rowApplies(row({ id: "a", minQty: 100, price: 50, currency: "EUR" }), ctx)).toBe(false);
    expect(rowApplies(row({ id: "a", minQty: 10, price: 50, currency: "EUR" }), ctx)).toBe(true);
  });

  it("страна строки должна совпасть, а неизвестная страна страновую строку не берёт", () => {
    const r = row({ id: "a", country: "CH", price: 50, currency: "EUR" });
    expect(rowApplies(r, ctx)).toBe(false);
    expect(rowApplies(r, { ...ctx, country: "CH" })).toBe(true);
    expect(rowApplies(r, { ...ctx, country: null })).toBe(false);
  });

  it("дилерская строка не достаётся не-дилеру, индивидуальная — чужому", () => {
    const dealers = row({ id: "a", scope: "DEALERS", discountPercent: 5 });
    expect(rowApplies(dealers, ctx)).toBe(false);
    expect(rowApplies(dealers, { ...ctx, isDealer: true })).toBe(true);

    const mine = row({ id: "b", scope: "COMPANY", buyerCompanyId: "buyer", price: 52, currency: "EUR" });
    expect(rowApplies(mine, ctx)).toBe(true);
    expect(rowApplies(mine, { ...ctx, buyerCompanyId: "other" })).toBe(false);
    // Сам производитель смотрит прайс без покупателя — индивидуальные строки не в счёт.
    expect(rowApplies(mine, { ...ctx, buyerCompanyId: null })).toBe(false);
  });

  it("срок обеими границами", () => {
    const soon = row({ id: "a", price: 1, currency: "EUR", validFrom: new Date("2026-12-20T00:00:00.000Z") });
    const past = row({ id: "b", price: 1, currency: "EUR", validTo: new Date("2026-12-01T00:00:00.000Z") });
    expect(rowApplies(soon, ctx)).toBe(false);
    expect(rowApplies(past, ctx)).toBe(false);
  });
});

describe("конкретность", () => {
  it("область сильнее страны, страна сильнее порога объёма", () => {
    const company = specificity(row({ id: "a", scope: "COMPANY", buyerCompanyId: "b" }));
    const country = specificity(row({ id: "b", country: "AT", minQty: 500 }));
    expect(company[0]).toBeGreaterThan(country[0]);
    expect(specificity(row({ id: "c", country: "AT" }))[1]).toBeGreaterThan(specificity(row({ id: "d", minQty: 500 }))[1]);
  });

  it("строка со сроком конкретнее бессрочной — иначе акция ничего не значит", () => {
    const dated = specificity(row({ id: "a", validTo: new Date("2026-12-31T00:00:00.000Z") }));
    const plain = specificity(row({ id: "b" }));
    expect(dated[3]).toBeGreaterThan(plain[3]);
  });
});

describe("действующая цена и объяснение", () => {
  const base = row({ id: "base", price: 60, currency: "EUR" });
  const ch = row({ id: "ch", country: "CH", price: 65, currency: "EUR" });
  const dealers = row({ id: "dealers", scope: "DEALERS", discountPercent: 5 });
  const vol = row({ id: "vol", minQty: 100, discountPercent: 8 });

  it("без строк цены нет вовсе", () => {
    expect(resolveWholesale([], ctx)).toBeNull();
  });

  it("базовая цена как есть", () => {
    const r = resolveWholesale([base], ctx)!;
    expect(r.price).toBe(60);
    expect(r.currency).toBe("EUR");
    expect(r.steps).toHaveLength(1);
  });

  it("скидка считается от следующей по конкретности строки с ценой, а не от «базовой»", () => {
    // Швейцария 65 → дилеры −5 % = 61,75 (пример из ТЗ 18).
    const r = resolveWholesale([base, ch, dealers], { ...ctx, country: "CH", isDealer: true })!;
    expect(r.price).toBe(61.75);
    expect(r.steps.map((s) => s.rowId)).toEqual(["ch", "dealers"]);
    // Та же дилерская скидка от австрийской базы даёт другое число — у процента нет
    // второго автора: правка базы тянет дилерскую за собой.
    expect(resolveWholesale([base, ch, dealers], { ...ctx, isDealer: true })!.price).toBe(57);
  });

  it("две скидки складываются по цепочке от менее конкретной к более конкретной", () => {
    const r = resolveWholesale([base, dealers, vol], { ...ctx, isDealer: true, qty: 150 })!;
    // 60 → −8 % (от 100 шт.) = 55,20 → −5 % (дилеры) = 52,44. Самая адресная скидка
    // называется последней — тем же порядком, которым решается спор конкретности.
    expect(r.steps.map((s) => s.rowId)).toEqual(["base", "vol", "dealers"]);
    expect(r.price).toBe(52.44);
  });

  it("процент без строки с ценой ниже неприменим и назван вслух", () => {
    const r = resolveWholesale([dealers], { ...ctx, isDealer: true });
    expect(r).toBeNull();
    const r2 = resolveWholesale([dealers, row({ id: "p", price: 10, currency: "EUR", minQty: 500 })], { ...ctx, isDealer: true });
    expect(r2).toBeNull();
  });

  it("индивидуальный договор перебивает всё, включая акцию", () => {
    const promo = row({ id: "promo", discountPercent: 10, validTo: new Date("2026-12-31T00:00:00.000Z") });
    const mine = row({ id: "mine", scope: "COMPANY", buyerCompanyId: "buyer", price: 52, currency: "EUR" });
    const r = resolveWholesale([base, promo, mine], ctx)!;
    // Самая конкретная строка с ценой — индивидуальная; акция общего уровня к ней не
    // применяется, потому что она **менее** конкретна и в цепочку выше не попадает.
    expect(r.price).toBe(52);
    expect(r.rowId).toBe("mine");
  });

  it("акция со сроком побеждает бессрочную базу", () => {
    const promo = row({ id: "promo", price: 54, currency: "EUR", validTo: new Date("2026-12-31T00:00:00.000Z") });
    expect(resolveWholesale([base, promo], ctx)!.price).toBe(54);
  });
});

describe("разбор формы", () => {
  const good = {
    scope: "ALL",
    buyerCompanyId: null,
    country: null,
    minQty: "",
    price: "60",
    currency: "EUR",
    discountPercent: "",
    unit: "pcs",
    validFrom: null,
    validTo: null,
    note: null,
  };

  it("принимает базовую строку", () => {
    const r = parseWholesaleInput(good, { rowCount: 0 });
    expect(r.ok && r.value.price).toBe(60);
    expect(r.ok && r.value.minQty).toBe(0);
  });

  it("цена и процент разом — отказ; ни того ни другого — тоже", () => {
    expect(parseWholesaleInput({ ...good, discountPercent: "5" }, { rowCount: 0 })).toMatchObject({ reason: "amount_conflict" });
    expect(parseWholesaleInput({ ...good, price: "" }, { rowCount: 0 })).toMatchObject({ reason: "amount_required" });
  });

  it("индивидуальный договор требует продавца, общая строка его не принимает", () => {
    expect(parseWholesaleInput({ ...good, scope: "COMPANY" }, { rowCount: 0 })).toMatchObject({ reason: "buyer_required" });
    expect(parseWholesaleInput({ ...good, buyerCompanyId: "x" }, { rowCount: 0 })).toMatchObject({ reason: "buyer_unexpected" });
  });

  it("скидку вне 0,1…90 не принимаем", () => {
    expect(parseWholesaleInput({ ...good, price: "", discountPercent: "500" }, { rowCount: 0 })).toMatchObject({ reason: "discount_invalid" });
    expect(parseWholesaleInput({ ...good, price: "", discountPercent: String(DISCOUNT_MAX) }, { rowCount: 0 }).ok).toBe(true);
  });

  it("валюта только из списка цен, страна только настоящая, срок не задом наперёд", () => {
    expect(parseWholesaleInput({ ...good, currency: "XXX" }, { rowCount: 0 })).toMatchObject({ reason: "currency_invalid" });
    expect(parseWholesaleInput({ ...good, country: "ZZ" }, { rowCount: 0 })).toMatchObject({ reason: "country_invalid" });
    expect(
      parseWholesaleInput({ ...good, validFrom: "2026-12-20", validTo: "2026-12-01" }, { rowCount: 0 }),
    ).toMatchObject({ reason: "dates_backwards" });
  });

  it("потолок строк — сторож", () => {
    expect(parseWholesaleInput(good, { rowCount: MAX_WHOLESALE_ROWS })).toMatchObject({ reason: "too_many_rows" });
  });
});

describe("рекомендованная розничная", () => {
  it("пустое поле снимает её, а не пишет ноль", () => {
    expect(parseRrp("", "EUR")).toEqual({ ok: true, value: null });
  });
  it("число с валютой", () => {
    expect(parseRrp("120", "eur")).toEqual({ ok: true, value: { price: 120, currency: "EUR" } });
    expect(parseRrp("120", "XXX")).toMatchObject({ reason: "currency_invalid" });
    expect(parseRrp("0", "EUR")).toMatchObject({ reason: "price_invalid" });
  });
});

describe("торг", () => {
  it("своим же ходом подряд торг не двигают", () => {
    expect(canMove({ status: "OPEN", lastSide: "BUYER" }, "BUYER")).toBe(false);
    expect(canMove({ status: "OPEN", lastSide: "BUYER" }, "OWNER")).toBe(true);
  });

  it("решённый торг ходом не оживляют", () => {
    expect(canMove({ status: "ACCEPTED", lastSide: "OWNER" }, "BUYER")).toBe(false);
    expect(canMove({ status: "REJECTED", lastSide: "OWNER" }, "BUYER")).toBe(false);
  });

  it("принять можно только названную другой стороной цену", () => {
    const req = { status: "OPEN", lastSide: "OWNER" } as const;
    expect(canAccept(req, "BUYER", { side: "OWNER", price: 52, currency: "EUR" })).toBe(true);
    expect(canAccept(req, "BUYER", { side: "OWNER", price: null, currency: null })).toBe(false);
    expect(canAccept(req, "OWNER", { side: "OWNER", price: 52, currency: "EUR" })).toBe(false);
    expect(canAccept(req, "BUYER", null)).toBe(false);
  });
});
