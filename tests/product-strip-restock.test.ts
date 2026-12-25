import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import ru from "../messages/ru.json";
import { STRIP_STEPS, stageStrip } from "@/lib/products/stage-strip";
import { restockNeeds } from "@/lib/warehouse/restock";

const base = {
  published: true,
  kind: "GOODS",
  offer: { sellable: true, lowQty: 5 },
  shelfQty: 0,
  storeQty: 0,
  everStocked: false,
  futureSlots: 0,
  payLive: false,
};

describe("полоса стадий товара", () => {
  it("черновик зовёт опубликовать паспорт", () => {
    const s = stageStrip({ ...base, published: false, offer: null });
    expect(s.next).toBe("passport");
    expect(s.steps.map((x) => x.key)).toEqual(STRIP_STEPS.filter((k) => k !== "schedule"));
  });

  it("без цены зовёт поставить цену, а остановленное предложение помечено", () => {
    expect(stageStrip({ ...base, offer: null }).next).toBe("price");
    const stopped = stageStrip({ ...base, offer: { sellable: false, lowQty: null } });
    expect(stopped.next).toBe("price");
    expect(stopped.steps.find((x) => x.key === "price")?.state).toBe("stopped");
  });

  it("оплата не держит продавца: следующим идёт склад, а не оплата", () => {
    expect(stageStrip(base).next).toBe("warehouse");
    expect(stageStrip({ ...base, storeQty: 10, everStocked: true }).next).toBe("shelf");
  });

  it("на полке без оплаты — товар в продаже, а следующим остаётся оплата", () => {
    const s = stageStrip({ ...base, shelfQty: 3, storeQty: 10, everStocked: true });
    expect(s.steps.find((x) => x.key === "live")?.state).toBe("done");
    expect(s.next).toBe("payment");
    expect(stageStrip({ ...base, shelfQty: 3, everStocked: true, payLive: true }).next).toBeNull();
  });

  it("у услуги нет склада и полки", () => {
    const s = stageStrip({ ...base, kind: "SERVICE" });
    expect(s.steps.map((x) => x.key)).toEqual(["passport", "price", "payment", "live"]);
    expect(s.steps.find((x) => x.key === "live")?.state).toBe("done");
  });

  it("у занятия шаг «Расписание», и без занятий запись не открыта (слайс IY)", () => {
    const none = stageStrip({ ...base, kind: "CLASS" });
    expect(none.steps.map((x) => x.key)).toEqual(["passport", "price", "schedule", "payment", "live"]);
    expect(none.next).toBe("schedule");
    expect(none.steps.find((x) => x.key === "live")?.state).toBe("todo");
    const some = stageStrip({ ...base, kind: "CLASS", futureSlots: 8 });
    expect(some.steps.find((x) => x.key === "live")?.state).toBe("done");
    expect(some.next).toBe("payment");
  });

  it("у каждого шага есть слова", () => {
    const strip = en.cabinetProducts.strip;
    for (const k of STRIP_STEPS) {
      expect(strip.step[k]).toBeTruthy();
      expect(strip.hint[k]).toBeTruthy();
      expect(strip.action[k]).toBeTruthy();
      expect((ru.cabinetProducts as Record<string, unknown>).strip).toBeTruthy();
    }
  });
});

describe("доложить со склада", () => {
  const shelf = (id: string, qty: number) => ({ warehouseId: id, name: id, pointId: null, qty });

  it("зовёт пополнить полку на пороге, начиная с самой пустой", () => {
    const needs = restockNeeds({
      lowQty: 5,
      shelves: [shelf("a", 4), shelf("b", 0), shelf("c", 9)],
      storeQty: 20,
      openTaskShelves: new Set(),
    });
    expect(needs.map((n) => n.warehouseId)).toEqual(["b", "a"]);
  });

  it("молчит без порога, при пустом складе и при открытой задаче", () => {
    const shelves = [shelf("a", 1)];
    expect(restockNeeds({ lowQty: null, shelves, storeQty: 20, openTaskShelves: new Set() })).toEqual([]);
    expect(restockNeeds({ lowQty: 5, shelves, storeQty: 0, openTaskShelves: new Set() })).toEqual([]);
    expect(restockNeeds({ lowQty: 5, shelves, storeQty: 20, openTaskShelves: new Set(["a"]) })).toEqual([]);
  });

  it("у задачи есть слова с подстановками", () => {
    expect(en.cabinetTasks.restock.title).toContain("{product}");
    expect(en.cabinetTasks.restock.details).toContain("{store}");
  });
});
