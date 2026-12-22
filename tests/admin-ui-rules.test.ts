import { describe, expect, it } from "vitest";
import {
  ADMIN_BUTTON,
  ADMIN_BUTTON_DANGER,
  ADMIN_BUTTON_SECONDARY,
  ADMIN_COLUMN,
  ADMIN_TILE,
  ADMIN_FILTER_GRID,
  ADMIN_FILTER_TILE,
  ADMIN_TAB_STRIP,
} from "@/lib/admin-ui";

describe("правила вида админки", () => {
  it("кнопка не ниже 44 px и во всю ширину", () => {
    for (const cls of [ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_BUTTON_DANGER]) {
      expect(cls).toContain("h-12");
      expect(cls).toContain("w-full");
      expect(cls).toContain("rounded-");
    }
  });

  it("колонка содержимого по центру", () => {
    expect(ADMIN_COLUMN).toContain("mx-auto");
    expect(ADMIN_COLUMN).toContain("max-w-");
  });

  it("плитка квадратная", () => {
    expect(ADMIN_TILE).toContain("aspect-square");
  });

  // Просьба владельца 22.11: внутри раздела листать только вниз. С 22.12 это
  // верно и для полосы разделов — она была последним местом с прокруткой вбок,
  // и живой замер показал цену: пять кнопок групп заняли 886 px в окне 358 px,
  // пятая стояла за краем целиком, и владелец не нашёл её с iPhone.
  it("вбок не листается ничего, включая полосу разделов", () => {
    expect(ADMIN_FILTER_GRID).toContain("grid");
    expect(ADMIN_FILTER_GRID).not.toContain("overflow-x");
    expect(ADMIN_FILTER_TILE).not.toContain("overflow-x");
    expect(ADMIN_TAB_STRIP).not.toContain("overflow-x");
    expect(ADMIN_TAB_STRIP).toContain("flex-wrap");
  });

  it("плитка фильтра не ниже пальца и не квадратная", () => {
    expect(ADMIN_FILTER_TILE).toContain("min-h-[72px]");
    expect(ADMIN_FILTER_TILE).not.toContain("aspect-square");
  });
});
