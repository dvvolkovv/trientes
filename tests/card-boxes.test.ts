import { describe, expect, it } from "vitest";
import { CARD_BOX_KEYS, cardBoxes, defaultOpenBox, type CardBoxKey } from "@/lib/products/card-boxes";

const all = (): Partial<Record<CardBoxKey, boolean>> =>
  Object.fromEntries(CARD_BOX_KEYS.map((k) => [k, true]));

describe("ящики карточки", () => {
  it("пустой ящик не рисуется, а про который не спросили — считается пустым", () => {
    expect(cardBoxes("GOODS", {})).toEqual([]);
    expect(cardBoxes("GOODS", { overview: true })).toEqual(["overview"]);
  });

  it("порядок один и расписание стоит выше «где купить»", () => {
    const boxes = cardBoxes("CLASS", all());
    expect(boxes.indexOf("schedule")).toBeLessThan(boxes.indexOf("where-to-buy"));
    expect(boxes.indexOf("overview")).toBe(0);
  });

  it("расписания нет у товара, «рядом» нет у лицензии, уроков нет у занятия", () => {
    expect(cardBoxes("GOODS", all())).not.toContain("schedule");
    expect(cardBoxes("DIGITAL", all())).not.toContain("nearby");
    expect(cardBoxes("CLASS", all())).not.toContain("lessons");
    expect(cardBoxes("DIGITAL", all())).toContain("lessons");
  });

  it("незнакомый тип получает общий минимум, а не набор товара", () => {
    const boxes = cardBoxes("NOPE", all());
    expect(boxes).toContain("overview");
    expect(boxes).not.toContain("schedule");
    expect(boxes).not.toContain("nearby");
  });

  it("открыт обзор, а без него — первый из оставшихся", () => {
    expect(defaultOpenBox(cardBoxes("CLASS", all()))).toBe("overview");
    expect(defaultOpenBox(cardBoxes("CLASS", { schedule: true, reviews: true }))).toBe("schedule");
    expect(defaultOpenBox([])).toBeNull();
  });
});
