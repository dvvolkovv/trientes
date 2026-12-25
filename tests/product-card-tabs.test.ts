import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { PRODUCT_CARD_TABS, cardTabHref, pickCardTab, visibleCardTabs, type ProductCardTabFlags } from "@/lib/products/card-tabs";

const all = (v: boolean): ProductCardTabFlags =>
  Object.fromEntries(PRODUCT_CARD_TABS.map((k) => [k, v])) as ProductCardTabFlags;

describe("карточка товара вкладками (слайс IR)", () => {
  it("пустая вкладка не рисуется", () => {
    const flags = { ...all(false), passport: true, history: true };
    expect(visibleCardTabs(flags)).toEqual(["passport", "history"]);
  });
  it("чужое и скрытое значение — первая видимая вкладка", () => {
    const vis = visibleCardTabs({ ...all(false), passport: true, offer: true });
    expect(pickCardTab("offer", vis)).toBe("offer");
    expect(pickCardTab("stock", vis)).toBe("passport");
    expect(pickCardTab("nonsense", vis)).toBe("passport");
    expect(pickCardTab(undefined, vis)).toBe("passport");
  });
  it("адрес: паспорт без параметра, остальные с ?tab= и якорем", () => {
    expect(cardTabHref("/ru/p/1", "passport")).toBe("/ru/p/1");
    expect(cardTabHref("/ru/p/1", "stock", "stock")).toBe("/ru/p/1?tab=stock#stock");
  });
  it("у каждой вкладки есть подпись во всех языках", () => {
    for (const loc of ["en", "ru", "de", "ar", "zh-CN"]) {
      const m = JSON.parse(readFileSync(`messages/${loc}.json`, "utf8"));
      for (const k of [...PRODUCT_CARD_TABS, "label"]) expect(m.cabinetProducts.cardTabs[k], `${loc}.${k}`).toBeTruthy();
    }
  });
  it("страница правки рисует каждый раздел только в своей вкладке", () => {
    const src = readFileSync("src/app/[locale]/cabinet/companies/[id]/products/[productId]/page.tsx", "utf8");
    for (const k of PRODUCT_CARD_TABS) expect(src).toContain(`tab === "${k}"`);
    // Якорей без вкладки нет: «#offer» внутри страницы вёл бы в скрытую вкладку.
    expect(src).not.toMatch(/"#(offer|stock)"/);
  });
});

describe("форма паспорта — только во вкладке «Паспорт»", () => {
  it("тернарник формы не стоит после голого tab === … &&", () => {
    const src = readFileSync("src/app/[locale]/cabinet/companies/[id]/products/[productId]/page.tsx", "utf8");
    // `a && b ? c : <Form/>` рисует форму на всех остальных вкладках (поймано живым прогоном).
    expect(src).not.toMatch(/tab === "passport" && gate === "forbidden" \?/);
  });
});
