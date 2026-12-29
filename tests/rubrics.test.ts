/**
 * Границы справочника рубрик (слайс DX). Чистые правила: уровни дерева, проверка ввода
 * администратора, имя по локали, поиск, шаблон направления и отбор каталога.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  buildRubricTree,
  customKey,
  findRubricBySlug,
  parentLevelOf,
  parseCustomFields,
  parseRubricNames,
  pathOf,
  resolveRubricFilter,
  rubricFields,
  rubricName,
  searchRubrics,
  styleIdsBelong,
  validateRubricInput,
  type RubricRow,
} from "@/lib/rubrics/tree";
import { RUBRIC_FIELD_LIBRARY, RUBRIC_FIELD_KEYS, isLibraryField } from "@/lib/rubrics/field-library";
import { templateFor } from "@/lib/products/templates";
import { ADMIN_TABS } from "@/lib/admin-tabs";
import { SUPPORTED_LOCALES } from "@/lib/locales";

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

const TREE_ROWS: RubricRow[] = [
  row({ id: "s1", slug: "sport", level: "SECTION", names: { en: "Sport and fitness", ru: "Спорт и фитнес" }, sortOrder: 10 }),
  row({ id: "s2", slug: "culture", level: "SECTION", names: { en: "Culture", ru: "Культура" }, sortOrder: 20 }),
  row({
    id: "d1",
    slug: "yoga",
    level: "DIRECTION",
    parentId: "s1",
    names: { en: "Yoga", ru: "Йога" },
    categoryKey: "services",
    fieldKeys: ["style", "level", "duration"],
    formats: ["onsite", "online", "course"],
    sortOrder: 10,
  }),
  row({
    id: "d2",
    slug: "swimming",
    level: "DIRECTION",
    parentId: "s1",
    names: { en: "Swimming", ru: "Плавание" },
    categoryKey: "services",
    fieldKeys: ["poolName", "poolDepth"],
    formats: ["onsite"],
    sortOrder: 20,
  }),
  row({ id: "d3", slug: "dance", level: "DIRECTION", parentId: "s2", names: { en: "Dance", ru: "Танцы" }, categoryKey: "services", formats: ["onsite"] }),
  row({ id: "y1", slug: "hatha", level: "STYLE", parentId: "d1", names: { en: "Hatha", ru: "Хатха" }, sortOrder: 10 }),
  row({ id: "y2", slug: "vinyasa", level: "STYLE", parentId: "d1", names: { en: "Vinyasa", ru: "Виньяса" }, sortOrder: 20 }),
  row({ id: "c1", slug: "salsa", level: "STYLE", parentId: "d3", names: { en: "Salsa", ru: "Сальса" } }),
];

const tree = buildRubricTree(TREE_ROWS);

describe("дерево рубрик", () => {
  it("уровни знают своего родителя", () => {
    expect(parentLevelOf("SECTION")).toBeNull();
    expect(parentLevelOf("DIRECTION")).toBe("SECTION");
    expect(parentLevelOf("STYLE")).toBe("DIRECTION");
  });

  it("собирается по порядку и по уровням", () => {
    expect(tree.map((s) => s.slug)).toEqual(["sport", "culture"]);
    expect(tree[0].children.map((d) => d.slug)).toEqual(["yoga", "swimming"]);
    expect(tree[0].children[0].children.map((s) => s.slug)).toEqual(["hatha", "vinyasa"]);
  });

  it("висячая ветка в дерево не попадает: на экране она читалась бы как корень", () => {
    const orphans = buildRubricTree([row({ id: "x", slug: "x", level: "DIRECTION", parentId: "gone" })]);
    expect(orphans).toEqual([]);
  });

  it("путь собирается от раздела", () => {
    const node = findRubricBySlug(tree, "hatha")!;
    expect(pathOf(tree, node, "ru")).toEqual(["Спорт и фитнес", "Йога", "Хатха"]);
  });
});

describe("имя рубрики", () => {
  it("нет перевода — английское, а не пустая строка", () => {
    expect(rubricName({ en: "Yoga" }, "ru")).toBe("Yoga");
    expect(rubricName({ en: "Yoga", ru: "Йога" }, "ru")).toBe("Йога");
  });

  it("английское имя обязательно, чужие языки не принимаются", () => {
    expect(parseRubricNames({ ru: "Йога" })).toBeNull();
    expect(parseRubricNames({ en: "  " })).toBeNull();
    expect(parseRubricNames({ en: "Yoga", xx: "Yoga" })).toEqual({ en: "Yoga" });
  });
});

describe("проверка ввода администратора", () => {
  const base = { slug: "boxing", names: { en: "Boxing" }, branch: "SERVICES" };

  it("раздел заводится без родителя, направление — с ним", () => {
    expect(validateRubricInput({ ...base, level: "SECTION" }).ok).toBe(true);
    const noParent = validateRubricInput({ ...base, level: "DIRECTION" });
    expect(noParent.ok ? "ok" : noParent.reason).toBe("parent_required");
    const extra = validateRubricInput({ ...base, level: "SECTION", parentId: "s1" });
    expect(extra.ok ? "ok" : extra.reason).toBe("parent_forbidden");
  });

  it("ключ для ссылок — латиница, цифры и дефис", () => {
    for (const slug of ["Бокс", "a", "", "box ing", "box/ing"]) {
      const res = validateRubricInput({ ...base, slug, level: "SECTION" });
      expect(res.ok ? "ok" : res.reason, slug).toBe("slug_invalid");
    }
  });

  it("у направления обязательны категория и хотя бы один формат", () => {
    const noCategory = validateRubricInput({ ...base, level: "DIRECTION", parentId: "s1", formats: ["onsite"] });
    expect(noCategory.ok ? "ok" : noCategory.reason).toBe("category_invalid");
    const noFormat = validateRubricInput({ ...base, level: "DIRECTION", parentId: "s1", categoryKey: "services", formats: [] });
    expect(noFormat.ok ? "ok" : noFormat.reason).toBe("formats_invalid");
  });

  it("поля шаблона — только из библиотеки", () => {
    const res = validateRubricInput({
      ...base,
      level: "DIRECTION",
      parentId: "s1",
      categoryKey: "services",
      formats: ["onsite"],
      fieldKeys: ["style", "unknownField"],
    });
    expect(res.ok ? "ok" : res.reason).toBe("fields_invalid");
  });

  it("категория, поля и форматы у раздела и стиля не хранятся: читать их некому", () => {
    const res = validateRubricInput({
      ...base,
      level: "STYLE",
      parentId: "d1",
      categoryKey: "food",
      formats: ["onsite"],
      fieldKeys: ["style"],
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.categoryKey).toBeNull();
      expect(res.data.formats).toEqual([]);
      expect(res.data.fieldKeys).toEqual([]);
    }
  });
});

describe("свои поля администратора", () => {
  it("ключ выводится из названия, пустое название не принимается", () => {
    expect(customKey("Нужен коврик")).toMatch(/^custom_/);
    expect(customKey("Mat rental")).toBe("custom_mat_rental");
    expect(parseCustomFields([{ label: "  ", type: "text" }])).toBeNull();
  });

  it("закрытый список без значений не принимается", () => {
    expect(parseCustomFields([{ label: "Pool type", type: "select", options: [] }])).toBeNull();
    expect(parseCustomFields([{ label: "Pool type", type: "select", options: ["25 m", "50 m"] }])).toHaveLength(1);
  });

  it("два своих поля с одним ключом затирали бы друг друга — отказ", () => {
    expect(parseCustomFields([{ label: "Mat", type: "text" }, { label: "mat", type: "text" }])).toBeNull();
  });
});

describe("шаблон направления", () => {
  it("поля библиотеки идут первыми, свои — следом", () => {
    const fields = rubricFields({
      fieldKeys: ["style", "duration"],
      customFields: [{ key: "custom_mat", label: "Mat rental", type: "text" }],
    });
    expect(fields.map((f) => f.key)).toEqual(["style", "duration", "custom_mat"]);
    expect(fields[2].label).toBe("Mat rental");
  });

  it("рубрика сильнее категории, а категория — типа; ключ не дублируется", () => {
    const fields = templateFor("CLASS", "food", [{ key: "style", type: "select", options: ["hatha"], level: 2 }]);
    const style = fields.filter((f) => f.key === "style");
    expect(style).toHaveLength(1);
    expect(style[0].type).toBe("select");
  });

  it("без рубрики шаблон остаётся прежним", () => {
    expect(templateFor("CLASS", "services").map((f) => f.key)).toContain("level");
  });
});

describe("поиск по слову", () => {
  it("ищет по всем локалям названия", () => {
    expect(searchRubrics(tree, "yoga").map((h) => h.direction.slug)).toEqual(["yoga"]);
    expect(searchRubrics(tree, "йог").map((h) => h.direction.slug)).toEqual(["yoga"]);
  });

  it("слово раздела отдаёт все его направления", () => {
    expect(searchRubrics(tree, "sport").map((h) => h.direction.slug)).toEqual(["yoga", "swimming"]);
  });

  it("совпадение по стилю объясняет себя стилем в пути", () => {
    const hits = searchRubrics(tree, "сальса");
    expect(hits).toHaveLength(1);
    expect(hits[0].style?.slug).toBe("salsa");
    expect(hits[0].direction.slug).toBe("dance");
  });

  it("одна буква поиском не считается", () => {
    expect(searchRubrics(tree, "й")).toEqual([]);
  });
});

describe("отбор каталога", () => {
  it("раздел — все направления, направление — себя, стиль — свой фильтр", () => {
    expect(resolveRubricFilter(tree, "sport")).toEqual({ directionIds: ["d1", "d2"], styleId: null });
    expect(resolveRubricFilter(tree, "yoga")).toEqual({ directionIds: ["d1"], styleId: null });
    expect(resolveRubricFilter(tree, "hatha")).toEqual({ directionIds: ["d1"], styleId: "y1" });
  });

  it("выдуманный ключ отбором не считается", () => {
    expect(resolveRubricFilter(tree, "nope")).toBeNull();
  });
});

describe("стили паспорта", () => {
  it("чужой стиль дал бы путь «Йога › Сальса» — не принимаем", () => {
    const yoga = findRubricBySlug(tree, "yoga")!;
    expect(styleIdsBelong(yoga, ["y1", "y2"])).toBe(true);
    expect(styleIdsBelong(yoga, ["c1"])).toBe(false);
  });
});

describe("слова справочника", () => {
  const read = (locale: string) =>
    JSON.parse(fs.readFileSync(path.join(process.cwd(), "messages", `${locale}.json`), "utf8")) as Record<string, unknown>;
  const at = (obj: Record<string, unknown>, dotted: string): unknown =>
    dotted.split(".").reduce<unknown>((acc, k) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[k] : undefined), obj);

  it("закладка справочника есть в полосе админки", () => {
    expect(ADMIN_TABS.some((t) => t.key === "rubrics" && t.owner)).toBe(true);
  });

  it("каждое поле библиотеки опознаётся и названо по-английски", () => {
    const m = read("en");
    for (const key of RUBRIC_FIELD_KEYS) {
      expect(isLibraryField(key)).toBe(true);
      expect(at(m, `products.attr.${key}`), `products.attr.${key}`).toBeTypeOf("string");
    }
    for (const f of RUBRIC_FIELD_LIBRARY) {
      if (f.unit) expect(at(m, `products.attrUnit.${f.unit}`), `attrUnit.${f.unit}`).toBeTypeOf("string");
      for (const o of f.options ?? []) {
        expect(at(m, `products.attrOption.${f.key}.${o}`), `attrOption.${f.key}.${o}`).toBeTypeOf("string");
      }
    }
  });

  for (const locale of SUPPORTED_LOCALES) {
    it(`${locale}: экран справочника и три вида названы словами`, () => {
      const m = read(locale);
      for (const key of ["title", "subtitle", "about", "addSection", "addDirection", "addStyle", "fieldsHint", "formatsHint"]) {
        expect(at(m, `admin.rubrics.${key}`), `admin.rubrics.${key} (${locale})`).toBeTypeOf("string");
      }
      for (const f of ["onsite", "online", "course"]) {
        expect(at(m, `admin.rubrics.format.${f}`), `format.${f} (${locale})`).toBeTypeOf("string");
      }
      expect(at(m, "admin.tabs.rubrics"), `tabs.rubrics (${locale})`).toBeTypeOf("string");
    });
  }
});
