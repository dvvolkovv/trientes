import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import en from "../messages/en.json";
import { classesComposerOpen, servicesFirst, tileLabelKey } from "@/lib/products/section-kind";
import { payMethodsFor } from "@/lib/classes/payment";

describe("экран «Новое занятие» (слайс IY)", () => {
  it("раздел зовётся по роду занятий, без видов — по-старому", () => {
    expect(servicesFirst(["classes"])).toBe(true);
    expect(servicesFirst(["classes", "goods"])).toBe(false);
    expect(servicesFirst([])).toBe(false);
    expect(tileLabelKey("products", ["classes"])).toBe("productsServicesTile");
    expect(tileLabelKey("products", ["goods"])).toBe("tiles.products");
    expect(tileLabelKey("points", ["classes"])).toBe("tiles.points");
    expect(classesComposerOpen(["services"])).toBe(false);
  });

  it("оплату на входе продавец вправе выключить, и тогда кнопки наличных нет", () => {
    const base = { price: { amount: 20, currency: "EUR" }, payLink: null, hasPass: false };
    expect(payMethodsFor(base).cash).toBe(true);
    expect(payMethodsFor({ ...base, cashAllowed: false }).cash).toBe(false);
  });

  it("форма цены страницы паспорта не затирает выбор: не названное поле не пишется", () => {
    const src = readFileSync("src/lib/products/offer-write.ts", "utf8");
    expect(src).toMatch(/payAtEntry === undefined \? \{\} :/);
  });

  it("у каждого слова экрана есть строка", () => {
    const src = readFileSync("src/components/product/service-composer.tsx", "utf8");
    const keys = [...src.matchAll(/\bt\("([a-zA-Z.]+)"/g)].map((m) => m[1]);
    const dict = en.serviceComposer as Record<string, unknown>;
    const get = (path: string) => path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], dict);
    const missing = keys.filter((k) => get(k) === undefined && get(`path.${k}`) === undefined);
    expect(missing).toEqual([]);
  });
});
