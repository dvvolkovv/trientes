import { describe, expect, it } from "vitest";
import {
  groupMembers,
  matchesRule,
  moveInOrder,
  readShopGroupRule,
  validateShopGroup,
  type GroupFacts,
} from "@/lib/shop-groups/rules";
import { showcaseShelves } from "@/lib/shop-groups/read";
import { COMPANY_TILES } from "@/lib/cabinet/company-nav";

const ID = (n: number) => `cm${String(n).padStart(10, "0")}x`;

const tea: GroupFacts = {
  productId: ID(1),
  price: 12,
  currency: "EUR",
  rubricId: ID(100),
  rubricParentId: ID(10),
  category: "food",
  originCountry: "CN",
  inStock: true,
};
const lamp: GroupFacts = { ...tea, productId: ID(2), price: 45, rubricId: null, rubricParentId: null, category: "home", originCountry: "AT", inStock: false };
const massage: GroupFacts = { ...tea, productId: ID(3), price: 30, currency: "USD", rubricId: null, rubricParentId: null, category: "services", originCountry: null, inStock: null };

describe("validateShopGroup", () => {
  it("принимает ручную группу и снимает повторы", () => {
    const r = validateShopGroup({ name: "  Новинки  декабря ", kind: "MANUAL", productIds: [ID(1), ID(1), "bad id"] });
    expect(r).toEqual({ ok: true, data: { name: "Новинки декабря", kind: "MANUAL", productIds: [ID(1)] } });
  });
  it("отвергает короткое имя, ссылку и пустую ручную группу", () => {
    expect(validateShopGroup({ name: "x", kind: "MANUAL", productIds: [ID(1)] })).toMatchObject({ reason: "name_short" });
    expect(validateShopGroup({ name: "Скидки на shop.example/x", kind: "MANUAL", productIds: [ID(1)] })).toMatchObject({
      reason: "name_link",
    });
    expect(validateShopGroup({ name: "Новинки", kind: "MANUAL", productIds: [] })).toMatchObject({ reason: "items_empty" });
  });
  it("правило без условий — не правило", () => {
    expect(validateShopGroup({ name: "Всё", kind: "RULE", rule: {} })).toMatchObject({ reason: "rule_empty" });
  });
  it("цена требует валюты из списка и понимает запятую", () => {
    expect(validateShopGroup({ name: "До 30", kind: "RULE", rule: { priceMax: "29,90", currency: "eur" } })).toEqual({
      ok: true,
      data: { name: "До 30", kind: "RULE", rule: { priceMax: { amount: 29.9, currency: "EUR" } } },
    });
    expect(validateShopGroup({ name: "До 30", kind: "RULE", rule: { priceMax: "30", currency: "CZK" } })).toMatchObject({
      reason: "currency_invalid",
    });
    expect(validateShopGroup({ name: "До 30", kind: "RULE", rule: { priceMax: "много", currency: "EUR" } })).toMatchObject({
      reason: "price_invalid",
    });
  });
  it("незнакомая группа каталога и негодная страна — отказ", () => {
    expect(validateShopGroup({ name: "Чай", kind: "RULE", rule: { category: "tea" } })).toMatchObject({ reason: "category_invalid" });
    expect(validateShopGroup({ name: "Чай", kind: "RULE", rule: { originCountry: "China" } })).toMatchObject({
      reason: "country_invalid",
    });
  });
});

describe("matchesRule", () => {
  it("раздел значит «все его направления», направление — себя", () => {
    expect(matchesRule(tea, { rubricId: ID(10) })).toBe(true);
    expect(matchesRule(tea, { rubricId: ID(100) })).toBe(true);
    expect(matchesRule(tea, { rubricId: ID(11) })).toBe(false);
  });
  it("цену другой валюты не сравниваем", () => {
    expect(matchesRule(massage, { priceMax: { amount: 100, currency: "EUR" } })).toBe(false);
    expect(matchesRule(tea, { priceMax: { amount: 12, currency: "EUR" } })).toBe(true);
    expect(matchesRule(lamp, { priceMax: { amount: 30, currency: "EUR" } })).toBe(false);
  });
  it("наличие: нет на полке — мимо, у услуги наличия нет — проходит", () => {
    expect(matchesRule(lamp, { inStock: true })).toBe(false);
    expect(matchesRule(massage, { inStock: true })).toBe(true);
  });
  it("условия складываются через «и»", () => {
    expect(matchesRule(tea, { originCountry: "CN", category: "food" })).toBe(true);
    expect(matchesRule(tea, { originCountry: "CN", category: "home" })).toBe(false);
  });
});

describe("readShopGroupRule", () => {
  it("негодная запись — пустая группа, а не «все позиции»", () => {
    expect(readShopGroupRule(null)).toBeNull();
    expect(readShopGroupRule({})).toBeNull();
    expect(readShopGroupRule({ priceMax: { amount: -1, currency: "EUR" } })).toBeNull();
    expect(groupMembers({ id: "g", kind: "RULE", rule: null }, [tea, lamp])).toEqual([]);
  });
  it("читает то, что записала проверка", () => {
    const v = validateShopGroup({ name: "Чай Китая", kind: "RULE", rule: { originCountry: "cn", inStock: true } });
    if (!v.ok || v.data.kind !== "RULE") throw new Error("ожидалось правило");
    expect(readShopGroupRule(JSON.parse(JSON.stringify(v.data.rule)))).toEqual(v.data.rule);
  });
});

describe("полки витрины", () => {
  it("ручная группа держит порядок витрины, пустая полка не показывается", () => {
    const groups = [
      { id: "a", name: "Подарки", kind: "MANUAL" as const, rule: null, sortOrder: 0, productIds: [ID(2), ID(1)] },
      { id: "b", name: "Пусто", kind: "RULE" as const, rule: { originCountry: "JP" }, sortOrder: 1, productIds: [] },
      { id: "c", name: "Китай", kind: "RULE" as const, rule: { originCountry: "CN" }, sortOrder: 2, productIds: [] },
    ];
    const shelves = showcaseShelves(groups, [tea, lamp, massage]);
    expect(shelves.map((s) => s.id)).toEqual(["a", "c"]);
    expect(shelves[0].members.map((m) => m.productId)).toEqual([ID(1), ID(2)]);
  });
  it("перестановка соседей и край", () => {
    expect(moveInOrder(["a", "b", "c"], 1, -1)).toEqual(["b", "a", "c"]);
    expect(moveInOrder(["a", "b"], 0, -1)).toBeNull();
  });
  it("плитка групп стоит на витрине под правом позиций", () => {
    expect(COMPANY_TILES.find((t) => t.key === "shopGroups")).toMatchObject({ group: "showcase", section: "products", path: "groups" });
  });
});
