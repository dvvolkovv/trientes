import { describe, expect, it } from "vitest";
import { productStage, stageCounts, PRODUCT_STAGES } from "@/lib/products/stages";
import { defaultWarehousePlan, defaultWarehouseOverflow } from "@/lib/warehouse/defaults";
import { MAX_WAREHOUSES } from "@/lib/warehouse/rules";
import en from "../messages/en.json";

const base = { published: true, kind: "GOODS", offer: { sellable: true, lowQty: null }, shelfQty: 0, storeQty: 0, everStocked: false, futureSlots: 0 };

describe("стадия позиции", () => {
  it("идёт по пути товара", () => {
    expect(productStage({ ...base, published: false })).toBe("draft");
    expect(productStage({ ...base, offer: null })).toBe("noOffer");
    expect(productStage({ ...base, offer: { sellable: false, lowQty: null } })).toBe("stopped");
    expect(productStage(base)).toBe("noStock");
    expect(productStage({ ...base, storeQty: 5 })).toBe("warehouse");
    expect(productStage({ ...base, storeQty: 5, shelfQty: 3 })).toBe("shelf");
    expect(productStage({ ...base, everStocked: true })).toBe("out");
  });
  it("мало — только при названном пороге", () => {
    expect(productStage({ ...base, shelfQty: 2, offer: { sellable: true, lowQty: 3 } })).toBe("low");
    expect(productStage({ ...base, shelfQty: 4, offer: { sellable: true, lowQty: 3 } })).toBe("shelf");
    expect(productStage({ ...base, shelfQty: 1 })).toBe("shelf");
  });
  it("у услуги склада нет", () => {
    expect(productStage({ ...base, kind: "SERVICE" })).toBe("service");
    expect(productStage({ ...base, kind: "CLASS", everStocked: true, futureSlots: 3 })).toBe("service");
  });
  it("занятие без будущих занятий — «запись не открыта» (слайс IY)", () => {
    expect(productStage({ ...base, kind: "CLASS" })).toBe("noSchedule");
    expect(productStage({ ...base, kind: "CLASS", futureSlots: 1 })).toBe("service");
    // Услуге расписание не нужно вовсе.
    expect(productStage({ ...base, kind: "SERVICE" })).toBe("service");
  });
  it("плитки считают каждую позицию один раз", () => {
    expect(stageCounts(["draft", "shelf", "shelf"])).toEqual({ draft: 1, shelf: 2 });
  });
  it("у каждой стадии есть слово", () => {
    const words = (en as any).cabinetProducts.stage;
    for (const s of PRODUCT_STAGES) expect(typeof words[s]).toBe("string");
  });
});

describe("склады по умолчанию", () => {
  const p1 = { id: "p1", name: "Вена", type: "SHOP" };
  const p2 = { id: "p2", name: "Сайт", type: "ONLINE" };
  it("заводит основной склад и полку на каждую точку", () => {
    expect(defaultWarehousePlan([], [p1, p2])).toEqual([
      { kind: "WHOLESALE", role: "main", pointId: null, online: false },
      { kind: "SHELF", role: "point", pointId: "p1", pointName: "Вена", online: false },
      { kind: "SHELF", role: "point", pointId: "p2", pointName: "Сайт", online: true },
    ]);
  });
  it("не дублирует уже заведённое и не воскрешает архив", () => {
    const existing = [
      { kind: "WHOLESALE" as const, pointId: null, online: false, archivedAt: null },
      { kind: "SHELF" as const, pointId: "p1", online: false, archivedAt: null },
    ];
    expect(defaultWarehousePlan(existing, [p1])).toEqual([]);
    const archived = [{ kind: "WHOLESALE" as const, pointId: null, online: false, archivedAt: new Date() }];
    expect(defaultWarehousePlan(archived, [])).toHaveLength(1);
  });
  it("упирается в потолок и называет остаток", () => {
    const existing = Array.from({ length: MAX_WAREHOUSES - 1 }, () => ({ kind: "THIRD_PARTY" as const, pointId: null, online: false, archivedAt: null }));
    expect(defaultWarehousePlan(existing, [p1, p2])).toHaveLength(1);
    expect(defaultWarehouseOverflow(existing, [p1, p2])).toBe(2);
  });
});
