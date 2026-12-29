import { describe, it, expect } from "vitest";
import {
  branchOfKind,
  kindsOfBranch,
  parseSectionKey,
  sectionKeyOf,
  buildBranchTiles,
  buildSectionTiles,
  buildDirectionTiles,
  type CatalogCombo,
} from "@/lib/catalog/tree";
import type { RubricNode } from "@/lib/rubrics/tree";

const node = (over: Partial<RubricNode> & { id: string; slug: string }): RubricNode => ({
  level: "SECTION", branch: "SERVICES", parentId: null, names: { en: over.slug, ru: over.slug }, naceCode: null,
  categoryKey: null, fieldKeys: [], customFields: [], formats: [], sortOrder: 0, archived: false,
  children: [], ...over,
} as RubricNode);

const yoga = node({ id: "d1", slug: "yoga", level: "DIRECTION", parentId: "s1", names: { en: "Yoga", ru: "Йога" } });
const massage = node({ id: "d2", slug: "massage", level: "DIRECTION", parentId: "s2", names: { en: "Massage", ru: "Массаж" } });
const TREE: RubricNode[] = [
  node({ id: "s1", slug: "sport", names: { en: "Sport", ru: "Спорт и фитнес" }, children: [yoga] }),
  node({ id: "s2", slug: "body", names: { en: "Body", ru: "Здоровье и тело" }, children: [massage] }),
];

const combos: CatalogCombo[] = [
  { kind: "CLASS", category: "services", rubricId: "d1", count: 3 },
  { kind: "PASS", category: "services", rubricId: null, count: 4 },
  { kind: "SERVICE", category: "health", rubricId: "d2", count: 2 },
  { kind: "GOODS", category: "food", rubricId: null, count: 5 },
  { kind: "DIGITAL", category: "electronics", rubricId: null, count: 1 },
];

describe("branchOfKind", () => {
  it("вещь или работа — вот и вся ветка", () => {
    expect(branchOfKind("GOODS")).toBe("goods");
    expect(branchOfKind("DIGITAL")).toBe("goods");
    expect(branchOfKind("SERVICE")).toBe("services");
    expect(branchOfKind("CLASS")).toBe("services");
    expect(branchOfKind("BOOKING")).toBe("services");
    expect(branchOfKind("PASS")).toBe("services");
  });

  it("незнакомый тип ветки не получает: молча приписать его к товарам значило бы соврать", () => {
    expect(branchOfKind("NOPE")).toBeNull();
    expect(kindsOfBranch("goods")).toEqual(["GOODS", "DIGITAL"]);
    expect(kindsOfBranch("services")).toEqual(["SERVICE", "CLASS", "BOOKING", "PASS"]);
  });
});

describe("ключ раздела", () => {
  it("рубрика сильнее категории, но без рубрики раздел берётся из категории", () => {
    expect(sectionKeyOf(TREE, "d1", "services")).toBe("r:sport");
    expect(sectionKeyOf(TREE, null, "services")).toBe("c:services");
    expect(sectionKeyOf(TREE, "нет такого", "food")).toBe("c:food");
  });

  it("ключ разбирается обратно, выдуманный — отбором не считается", () => {
    expect(parseSectionKey("r:sport")).toEqual({ kind: "rubric", key: "sport" });
    expect(parseSectionKey("c:food")).toEqual({ kind: "category", key: "food" });
    expect(parseSectionKey("food")).toBeNull();
    expect(parseSectionKey("x:food")).toBeNull();
    expect(parseSectionKey("c:неизвестно")).toBeNull();
  });
});

describe("плитки уровней", () => {
  it("ветки идут с числами и только непустые", () => {
    expect(buildBranchTiles(combos)).toEqual([
      { key: "goods", count: 6 },
      { key: "services", count: 9 },
    ]);
    expect(buildBranchTiles(combos.filter((c) => branchOfKind(c.kind) === "services"))).toEqual([
      { key: "services", count: 9 },
    ]);
  });

  it("разделы услуг: раздел рубрики плюс «без рубрики» из категории", () => {
    const tiles = buildSectionTiles(combos, TREE, "services", "ru");
    expect(tiles).toEqual([
      { key: "r:sport", label: "Спорт и фитнес", count: 3, rubric: true },
      { key: "r:body", label: "Здоровье и тело", count: 2, rubric: true },
      { key: "c:services", label: null, count: 4, rubric: false },
    ]);
  });

  it("разделы товаров — категории; подпись берёт страница, не мы", () => {
    expect(buildSectionTiles(combos, TREE, "goods", "ru")).toEqual([
      { key: "c:food", label: null, count: 5, rubric: false },
      { key: "c:electronics", label: null, count: 1, rubric: false },
    ]);
  });

  it("направления есть только у рубричного раздела", () => {
    expect(buildDirectionTiles(combos, TREE, "r:sport", "ru")).toEqual([
      { key: "yoga", label: "Йога", count: 3 },
    ]);
    expect(buildDirectionTiles(combos, TREE, "c:services", "ru")).toEqual([]);
  });

  it("пустых плиток не бывает: в тупик зайти нельзя", () => {
    expect(buildSectionTiles([], TREE, "services", "ru")).toEqual([]);
    expect(buildBranchTiles([])).toEqual([]);
  });
});
