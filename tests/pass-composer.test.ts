import { describe, expect, it } from "vitest";
import { passOrderPrice } from "@/lib/passes/order-sale";
import { opensInComposer } from "@/lib/products/section-kind";
import { BUY_BLOCKED_KINDS } from "@/lib/shop-orders/rules";

/**
 * Слайс JD: абонемент на экране занятия и выпуск абонемента по оплате ссылкой.
 * `composerSections` живёт в клиентском модуле, поэтому раздел «Где и когда» проверяется
 * по исходнику, а не импортом.
 */
import { readFileSync } from "node:fs";

describe("абонемент на экране занятия", () => {
  it("открывается в экране, как самостоятельное занятие", () => {
    expect(opensInComposer({ kind: "PASS", parentId: null, variantCount: 0 })).toBe(true);
    expect(opensInComposer({ kind: "CLASS", parentId: null, variantCount: 0 })).toBe(true);
    expect(opensInComposer({ kind: "PASS", parentId: "x", variantCount: 0 })).toBe(false);
    expect(opensInComposer({ kind: "GOODS", parentId: null, variantCount: 0 })).toBe(false);
  });

  it("у абонемента нет раздела «Где и когда»", () => {
    const src = readFileSync("src/components/product/service-composer.tsx", "utf8");
    // Раздел «Где и когда» снят только у абонемента: у услуги и аренды это время приёма
    // по желанию (слайс JF).
    expect(src).toMatch(/kind === "PASS" \? ALL_SECTIONS\.filter\(\(s\) => s\.key !== "when"\) : ALL_SECTIONS/);
  });

  it("абонемент покупается по ссылке — его блокирует не кнопка, а вход", () => {
    expect(BUY_BLOCKED_KINDS).not.toContain("PASS");
  });
});

describe("цена строки чека по оплаченному заказу", () => {
  it("снимок заказа в валюте предложения — он и есть цена", () => {
    expect(passOrderPrice({ amount: 90, unit: "EUR" }, { currency: "EUR", listPrice: 100 })).toBe(90);
  });
  it("выше витрины не бывает", () => {
    expect(passOrderPrice({ amount: 120, unit: "eur" }, { currency: "EUR", listPrice: 100 })).toBe(100);
  });
  it("заказ в монете или в долларах службы — цена витрины", () => {
    expect(passOrderPrice({ amount: 0.001, unit: "coin" }, { currency: "EUR", listPrice: 100 })).toBe(100);
    expect(passOrderPrice({ amount: 110, unit: "usd" }, { currency: "EUR", listPrice: 100 })).toBe(100);
  });
});
