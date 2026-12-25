import { describe, expect, it } from "vitest";
import { BULK_MAX, checkPriceChange, nextPrice, parseBulkIds, summarizeBulk } from "@/lib/products/bulk-rules";

describe("массовые действия: пачка", () => {
  it("уникальные id, без мусора, не больше потолка", () => {
    expect(parseBulkIds(["cmx0ivjni0001wj1lafk7lyr7", "cmx0ivjni0001wj1lafk7lyr7"])).toEqual({
      ok: true,
      ids: ["cmx0ivjni0001wj1lafk7lyr7"],
    });
    expect(parseBulkIds([])).toEqual({ ok: false, reason: "empty" });
    expect(parseBulkIds("x")).toEqual({ ok: false, reason: "ids_invalid" });
    expect(parseBulkIds(["../etc"])).toEqual({ ok: false, reason: "ids_invalid" });
    const many = Array.from({ length: BULK_MAX + 1 }, (_, i) => `cmxaaaaaaaaa${String(i).padStart(4, "0")}`);
    expect(parseBulkIds(many)).toEqual({ ok: false, reason: "too_many" });
  });
});

describe("массовые действия: цена", () => {
  it("поставить цену", () => {
    expect(nextPrice("10", { mode: "set", value: "12,5" })).toBe("12.5");
    expect(nextPrice("", { mode: "set", value: "7" })).toBe("7");
    expect(checkPriceChange({ mode: "set", value: "0" })).toEqual({ ok: false, reason: "value_invalid" });
  });
  it("процент — от своей цены строки, до цента", () => {
    expect(nextPrice("10", { mode: "percent", value: "10" })).toBe("11");
    expect(nextPrice("9.99", { mode: "percent", value: "-15" })).toBe("8.49");
    expect(nextPrice("", { mode: "percent", value: "10" })).toBeNull();
    expect(checkPriceChange({ mode: "percent", value: "-95" })).toEqual({ ok: false, reason: "percent_range" });
    expect(checkPriceChange({ mode: "percent", value: "0" })).toEqual({ ok: false, reason: "value_invalid" });
    expect(checkPriceChange({ mode: "percent", value: "abc" })).toEqual({ ok: false, reason: "value_invalid" });
  });
  it("сводка называет каждую отказавшую строку", () => {
    const s = summarizeBulk([
      { productId: "a", ok: true },
      { productId: "b", ok: false, reason: "no_offer" },
    ]);
    expect(s.done).toBe(1);
    expect(s.skipped).toEqual([{ productId: "b", ok: false, reason: "no_offer" }]);
  });
});
