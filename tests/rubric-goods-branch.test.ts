import { describe, expect, it } from "vitest";
import {
  branchTree,
  buildRubricTree,
  maxStylesFor,
  resolveRubricFilter,
  rubricBranchOfKind,
  validateRubricInput,
  type RubricRow,
} from "@/lib/rubrics/tree";
import { buildSectionTiles, sectionKeyOf } from "@/lib/catalog/tree";
import { axisFor } from "@/lib/products/kind-order";
import { stepBlocker } from "@/lib/products/wizard";

const row = (over: Partial<RubricRow> & Pick<RubricRow, "id" | "slug" | "level">): RubricRow => ({
  branch: "SERVICES",
  parentId: null,
  names: { en: over.slug },
  naceCode: null,
  categoryKey: null,
  fieldKeys: [],
  customFields: null,
  formats: [],
  sortOrder: 0,
  archivedAt: null,
  ...over,
});

const TREE = buildRubricTree([
  row({ id: "s1", slug: "sport", level: "SECTION" }),
  row({ id: "d1", slug: "yoga", level: "DIRECTION", parentId: "s1", categoryKey: "services", formats: ["onsite"] }),
  row({ id: "g1", slug: "food", level: "SECTION", branch: "GOODS", categoryKey: "food", sortOrder: 1010 }),
  row({ id: "g2", slug: "tea", level: "DIRECTION", branch: "GOODS", parentId: "g1", categoryKey: "food" }),
  row({ id: "g3", slug: "tea-green", level: "STYLE", branch: "GOODS", parentId: "g2" }),
]);

describe("ветка дерева по типу позиции", () => {
  it("товар и цифровой — товарная ветка, занятие и абонемент — услуги, прочее — без рубрики", () => {
    expect(rubricBranchOfKind("GOODS")).toBe("GOODS");
    expect(rubricBranchOfKind("DIGITAL")).toBe("GOODS");
    expect(rubricBranchOfKind("CLASS")).toBe("SERVICES");
    expect(rubricBranchOfKind("PASS")).toBe("SERVICES");
    expect(rubricBranchOfKind("SERVICE")).toBeNull();
    expect(rubricBranchOfKind("BOOKING")).toBeNull();
  });

  it("выбор видит только свою ветку", () => {
    expect(branchTree(TREE, "GOODS").map((s) => s.slug)).toEqual(["food"]);
    expect(branchTree(TREE, "SERVICES").map((s) => s.slug)).toEqual(["sport"]);
    expect(branchTree(TREE, null)).toEqual([]);
  });

  it("у вещи вид один, у занятия — несколько", () => {
    expect(maxStylesFor("GOODS")).toBe(1);
    expect(maxStylesFor("SERVICES")).toBeGreaterThan(1);
  });

  it("у товара ось — дерево, а шаг пропускает и рубрику, и общую группу", () => {
    expect(axisFor("GOODS")).toBe("tree");
    const base = { own: "mine", kind: "GOODS", category: "", rubricId: null, photoCount: 0, name: "", passportId: null } as never;
    expect(stepBlocker("category", base)).toBe("category");
    expect(stepBlocker("category", { ...(base as object), rubricId: "g2" } as never)).toBeNull();
    expect(stepBlocker("category", { ...(base as object), category: "food" } as never)).toBeNull();
  });
});

describe("проверка ввода владельца", () => {
  const names = { en: "Tea" };
  it("ветка обязательна", () => {
    expect(validateRubricInput({ slug: "tea", names, level: "SECTION" })).toEqual({ ok: false, reason: "branch_invalid" });
  });
  it("товарное направление без видов занятия — законно, у занятий — нет", () => {
    const goods = validateRubricInput({ slug: "tea", names, level: "DIRECTION", parentId: "g1", branch: "GOODS", categoryKey: "food", formats: ["onsite"] });
    expect(goods.ok && goods.data.formats).toEqual([]);
    expect(validateRubricInput({ slug: "yoga", names, level: "DIRECTION", parentId: "s1", branch: "SERVICES", categoryKey: "services" }).ok).toBe(false);
  });
  it("группа каталога у товарного раздела сохраняется, у раздела услуг — нет", () => {
    const g = validateRubricInput({ slug: "food", names, level: "SECTION", branch: "GOODS", categoryKey: "food" });
    expect(g.ok && g.data.categoryKey).toBe("food");
    const s = validateRubricInput({ slug: "sport", names, level: "SECTION", branch: "SERVICES", categoryKey: "food" });
    expect(s.ok && s.data.categoryKey).toBeNull();
    expect(validateRubricInput({ slug: "food", names, level: "SECTION", branch: "GOODS", categoryKey: "nope" }).ok).toBe(false);
  });
});

describe("каталог: одна плитка на раздел", () => {
  it("товар без рубрики с группой раздела встаёт в этот раздел, услуга — нет", () => {
    expect(sectionKeyOf(TREE, null, "food", "GOODS")).toBe("r:food");
    expect(sectionKeyOf(TREE, "g2", "food", "GOODS")).toBe("r:food");
    expect(sectionKeyOf(TREE, null, "food", "SERVICE")).toBe("c:food");
    expect(sectionKeyOf(TREE, null, "drinks", "GOODS")).toBe("c:drinks");
  });

  it("плиток «Продукты питания» не становится две", () => {
    const tiles = buildSectionTiles(
      [
        { kind: "GOODS", category: "food", rubricId: "g2", count: 2 },
        { kind: "GOODS", category: "food", rubricId: null, count: 3 },
      ],
      TREE,
      "goods",
      "en",
    );
    expect(tiles).toEqual([{ key: "r:food", label: "food", count: 5, rubric: true }]);
  });

  it("отбор раздела берёт и паспорта без рубрики этой группы", () => {
    expect(resolveRubricFilter(TREE, "food")).toEqual({ directionIds: ["g2"], styleId: null, fallbackCategory: "food" });
    expect(resolveRubricFilter(TREE, "sport")).toEqual({ directionIds: ["d1"], styleId: null });
  });
});
