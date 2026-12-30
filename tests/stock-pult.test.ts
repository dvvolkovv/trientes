import { describe, expect, it } from "vitest";
import { placeActions, pultTotals, recountDelta, sortLots, sortPlaces, type PultPlace } from "@/lib/warehouse/pult";

const place = (over: Partial<PultPlace>): PultPlace => ({
  warehouseId: "w",
  name: "W",
  kind: "WHOLESALE",
  online: false,
  pointName: null,
  lots: [],
  ...over,
});

describe("пульт товара: состояния", () => {
  it("доступно — только годное; просрочка и отзыв — своим числом", () => {
    const places = [
      place({ kind: "SHELF", lots: [{ lotId: "a", code: "A", expiresAt: null, qty: 3, state: "live" }] }),
      place({
        warehouseId: "w2",
        lots: [
          { lotId: "b", code: "B", expiresAt: null, qty: 5, state: "soon" },
          { lotId: "c", code: "C", expiresAt: null, qty: 2, state: "expired" },
          { lotId: "d", code: "D", expiresAt: null, qty: 4, state: "recalled" },
        ],
      }),
    ];
    expect(pultTotals(places, [{ movementId: "m", qty: 7, toName: null, carrierName: null, expectedAt: null }])).toEqual({
      available: 8,
      onShelf: 3,
      blocked: 6,
      inTransit: 7,
    });
  });
});

describe("пульт товара: кнопки", () => {
  it("«на полку» — только у склада с годным остатком и при живой полке", () => {
    const store = place({ lots: [{ lotId: null, code: null, expiresAt: null, qty: 5, state: "live" }] });
    expect(placeActions(store, { shelfCount: 1 })).toEqual(["receive", "shelf", "recount", "writeoff", "return"]);
    expect(placeActions(store, { shelfCount: 0 })).toEqual(["receive", "recount", "writeoff", "return"]);
    expect(placeActions(place({ kind: "SHELF", lots: store.lots }), { shelfCount: 2 })).toEqual(["receive", "recount", "writeoff", "return"]);
    const expiredOnly = place({ lots: [{ lotId: null, code: null, expiresAt: null, qty: 5, state: "expired" }] });
    expect(placeActions(expiredOnly, { shelfCount: 1 })).toEqual(["receive", "recount", "writeoff", "return"]);
  });

  it("списать и вернуть поставщику — только там, где есть остаток", () => {
    const empty = place({ lots: [{ lotId: null, code: null, expiresAt: null, qty: 0, state: "live" }] });
    expect(placeActions(empty, { shelfCount: 1 })).toEqual(["receive", "recount"]);
  });
});

describe("пульт товара: пересчёт", () => {
  it("проводит только разницу", () => {
    expect(recountDelta(10, "7")).toEqual({ ok: true, delta: -3 });
    expect(recountDelta(2.5, "3,75")).toEqual({ ok: true, delta: 1.25 });
    expect(recountDelta(4, "4")).toEqual({ ok: false, reason: "same" });
    expect(recountDelta(4, "много")).toEqual({ ok: false, reason: "qty_invalid" });
    expect(recountDelta(4, "-1")).toEqual({ ok: false, reason: "qty_invalid" });
  });
});

describe("пульт товара: порядок", () => {
  it("полки первыми, партии по ближайшему сроку, бессрочные последними", () => {
    const sorted = sortPlaces([place({ warehouseId: "a", name: "Склад" }), place({ warehouseId: "b", name: "Полка", kind: "SHELF" })]);
    expect(sorted.map((p) => p.warehouseId)).toEqual(["b", "a"]);
    const lots = sortLots([
      { lotId: "x", code: "X", expiresAt: null, qty: 1, state: "live" },
      { lotId: "y", code: "Y", expiresAt: new Date("2027-01-01"), qty: 1, state: "live" },
    ]);
    expect(lots.map((l) => l.lotId)).toEqual(["y", "x"]);
  });
});
