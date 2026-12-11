import { describe, expect, it } from "vitest";
import { capacityFromAttributes } from "@/lib/classes/rules";

describe("мест в группе из паспорта (слайс FV)", () => {
  it("читает характеристику capacity", () => {
    expect(capacityFromAttributes([{ key: "level", value: "advanced" }, { key: "capacity", unit: "place", value: "15" }])).toBe(15);
  });

  it("мусор, ноль и запредельное — не число мест, а их отсутствие", () => {
    expect(capacityFromAttributes([{ key: "capacity", value: "много" }])).toBeNull();
    expect(capacityFromAttributes([{ key: "capacity", value: "0" }])).toBeNull();
    expect(capacityFromAttributes([{ key: "capacity", value: "100000" }])).toBeNull();
    expect(capacityFromAttributes(null)).toBeNull();
    expect(capacityFromAttributes([{ key: "duration", value: "90" }])).toBeNull();
  });
});
