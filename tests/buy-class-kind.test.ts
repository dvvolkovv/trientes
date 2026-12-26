import { describe, it, expect } from "vitest";
import { buyable, unitPayable } from "@/lib/shop-orders/rules";

const link = { unit: "EUR", coinSymbol: null, hiddenAt: null };

describe("кнопка «Купить» и тип позиции", () => {
  it("у занятия кнопки нет: его оплачивает запись", () => {
    const base = { currency: "EUR", priceMode: null, payLink: link };
    expect(unitPayable(base)).toBe(true);
    expect(buyable({ ...base, productKind: "CLASS" })).toBe(false);
  });
  it("у товара правило прежнее", () => {
    const base = { currency: "EUR", priceMode: null, payLink: link };
    expect(buyable({ ...base, productKind: "GOODS" })).toBe(unitPayable(base));
  });
});
