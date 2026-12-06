/**
 * Варианты товара (ТЗ WPP 12.1, слайс DT). Спека
 * `docs/superpowers/specs/2026-12-05-wpp-product-variants-design.md`.
 *
 * Правила чистые, поэтому проверяются числами, а не экраном: набор осей задаёт первый
 * вариант, комбинация не повторяется, наследование идёт при чтении, а нажатие на чип
 * никогда не ведёт в 404.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SUPPORTED_LOCALES } from "@/lib/locales";
import {
  CUSTOM_AXIS,
  MAX_VARIANTS,
  MAX_VARIANT_AXES,
  axesOf,
  axisKey,
  axisOptions,
  checkVariantValues,
  overriddenFields,
  comboKey,
  inheritProduct,
  mergeAttributes,
  parseVariantValues,
  pickVariant,
  sortVariants,
  valueOfAxis,
  variantName,
  type VariantValue,
} from "@/lib/products/variants";
import { axisFieldsFor } from "@/lib/products/templates";

const size = (value: string): VariantValue => ({ key: "size", value });
const color = (value: string): VariantValue => ({ key: "color", value });

function messages(locale: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8"));
}
function at(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, key) => (acc as Record<string, unknown> | undefined)?.[key], obj);
}

describe("оси вариантов", () => {
  it("своя ось опознаётся по названию без учёта регистра", () => {
    expect(axisKey({ key: CUSTOM_AXIS, label: "Длительность" })).toBe(axisKey({ key: CUSTOM_AXIS, label: "длительность " }));
    expect(axisKey({ key: "size" })).toBe("size");
    // Своя ось «размер» и шаблонная ось `size` — разные оси: одна по названию, другая по ключу.
    expect(axisKey({ key: CUSTOM_AXIS, label: "size" })).not.toBe("size");
  });

  it("отпечаток комбинации не зависит от порядка значений", () => {
    expect(comboKey([size("M"), color("red")])).toBe(comboKey([color("red"), size("m")]));
    expect(comboKey([size("M")])).not.toBe(comboKey([size("L")]));
  });

  it("оси модели задаёт первый вариант, и порядок тоже его", () => {
    const axes = axesOf([{ values: [size("M"), color("red")] }, { values: [color("blue"), size("L")] }]);
    expect(axes.map((a) => a.key)).toEqual(["size", "color"]);
    expect(axesOf([])).toEqual([]);
  });

  it("у категории без осей шаблона ось задаётся своим названием", () => {
    expect(axisFieldsFor("GOODS", "clothing").map((f) => f.key)).toEqual(["size", "color"]);
    expect(axisFieldsFor("PASS", "services").map((f) => f.key)).toEqual(["visits", "validDays"]);
    expect(axisFieldsFor("GOODS", "other")).toEqual([]);
  });

  it("негодная запись значений выбрасывается, а не делает вариант безосевым", () => {
    expect(parseVariantValues([{ key: "size", value: "M" }, { key: "", value: "x" }, 7, null])).toEqual([size("M")]);
    expect(parseVariantValues("нет")).toEqual([]);
    // Третья ось не читается вовсе: больше двух осей руками не заполняют.
    expect(parseVariantValues([size("M"), color("red"), { key: "memory", value: "64" }])).toHaveLength(MAX_VARIANT_AXES);
  });
});

describe("охранники заведения варианта", () => {
  const existing = [{ id: "a", values: [size("M")] }];

  it("повтор комбинации отвергается вслух", () => {
    const res = checkVariantValues({ axes: [{ key: "size" }], existing, values: [size("m")] });
    expect(res).toEqual({ ok: false, reason: "variant_duplicate" });
  });

  it("свою прежнюю комбинацию правка повтором не считает", () => {
    const res = checkVariantValues({ axes: [{ key: "size" }], existing, values: [size("M")], selfId: "a" });
    expect(res.ok).toBe(true);
  });

  it("другие оси у второго варианта не принимаются", () => {
    const res = checkVariantValues({ axes: [{ key: "size" }], existing, values: [color("red")] });
    expect(res).toEqual({ ok: false, reason: "axes_mismatch" });
  });

  it("пустое значение, пустая ось и своя ось без названия отвергаются", () => {
    expect(checkVariantValues({ axes: [], existing: [], values: [size("")] })).toEqual({ ok: false, reason: "value_required" });
    expect(checkVariantValues({ axes: [], existing: [], values: [] })).toEqual({ ok: false, reason: "axes_required" });
    expect(
      checkVariantValues({ axes: [], existing: [], values: [{ key: CUSTOM_AXIS, value: "60 см" }] }),
    ).toEqual({ ok: false, reason: "label_required" });
  });

  it("третья ось и потолок вариантов отвергаются", () => {
    expect(
      checkVariantValues({
        axes: [],
        existing: [],
        values: [size("M"), color("red"), { key: "memory", value: "64" }],
      }),
    ).toEqual({ ok: false, reason: "axes_too_many" });
    const many = Array.from({ length: MAX_VARIANTS }, (_, i) => ({ id: `v${i}`, values: [size(`S${i}`)] }));
    expect(checkVariantValues({ axes: [{ key: "size" }], existing: many, values: [size("XXL")] })).toEqual({
      ok: false,
      reason: "too_many_variants",
    });
  });

  it("имя варианта собирается само", () => {
    expect(variantName("Чай зелёный", [size("100 г")])).toBe("Чай зелёный · 100 г");
    expect(variantName(" Чай ", [size("M"), color("red")])).toBe("Чай · M · red");
    expect(variantName("Чай", [])).toBe("Чай");
  });
});

describe("переключатель покупателя", () => {
  const family = [
    { slug: "m-red", values: [size("M"), color("red")] },
    { slug: "m-blue", values: [size("M"), color("blue")] },
    { slug: "l-red", values: [size("L"), color("red")] },
  ];

  it("числа в значениях сортируются по-человечески", () => {
    const sorted = sortVariants([
      { values: [{ key: "memory", value: "128" }] },
      { values: [{ key: "memory", value: "16" }] },
      { values: [{ key: "memory", value: "64" }] },
    ]);
    expect(sorted.map((v) => v.values[0].value)).toEqual(["16", "64", "128"]);
  });

  it("значения оси идут без повторов", () => {
    expect(axisOptions(family, { key: "size" })).toEqual(["L", "M"]);
    expect(axisOptions(family, { key: "color" })).toEqual(["red", "blue"]);
  });

  it("нажатие держит значение второй оси", () => {
    const current = [size("M"), color("blue")];
    expect(pickVariant(family, { key: "size" }, "L", current)?.slug).toBe("l-red");
    expect(pickVariant(family, { key: "color" }, "red", current)?.slug).toBe("m-red");
  });

  it("нажатие на несуществующую комбинацию ведёт к первому варианту этого значения, а не в 404", () => {
    // «L синий» у продавца нет вовсе — открывается «L красный».
    expect(pickVariant(family, { key: "size" }, "L", [size("M"), color("blue")])?.slug).toBe("l-red");
    expect(pickVariant(family, { key: "size" }, "XL", [])).toBeNull();
  });

  it("значение оси у варианта читается её ключом", () => {
    expect(valueOfAxis([size("M")], { key: "size" })).toBe("M");
    expect(valueOfAxis([size("M")], { key: "color" })).toBeNull();
  });
});

describe("наследование от модели", () => {
  const parent = {
    brand: "Zen",
    manufacturerName: "Zen GmbH",
    description: "Описание модели",
    usage: "Как пользоваться",
    ingredients: "Состав",
    attributes: [{ key: "material", value: "cotton" }],
    photos: [{ url: "/uploads/products/a.png" }],
    videoUrl: "/uploads/products/a.mp4",
    documents: [{ kind: "manual", url: "/uploads/products/a.pdf" }],
  };
  const emptyVariant = {
    brand: null,
    manufacturerName: null,
    description: "",
    usage: null,
    ingredients: null,
    attributes: null,
    photos: null,
    videoUrl: null,
    documents: null,
  };

  it("пустые поля варианта заполняются от модели", () => {
    const eff = inheritProduct(emptyVariant, parent, [size("M")]);
    expect(eff.description).toBe("Описание модели");
    expect(eff.usage).toBe("Как пользоваться");
    expect(eff.photos).toEqual(parent.photos);
    expect(eff.documents).toEqual(parent.documents);
    // Значение оси встаёт в характеристики: «Размер: M» виден в таблице, а не только в чипах.
    expect(eff.attributes).toEqual([{ key: "material", value: "cotton" }, { key: "size", value: "M" }]);
  });

  it("своё непустое значение варианта сильнее родительского", () => {
    const eff = inheritProduct({ ...emptyVariant, description: "Своё", photos: [{ url: "/uploads/products/b.png" }] }, parent);
    expect(eff.description).toBe("Своё");
    expect(eff.photos).toEqual([{ url: "/uploads/products/b.png" }]);
    expect(eff.usage).toBe("Как пользоваться");
  });

  it("без модели вариант остаётся собой", () => {
    const eff = inheritProduct({ ...emptyVariant, description: "Одиночка" }, null, [size("M")]);
    expect(eff.description).toBe("Одиночка");
    expect(eff.attributes).toEqual([{ key: "size", value: "M" }]);
  });

  it("значение оси заменяет одноимённую пару, а своя ось встаёт своим названием", () => {
    expect(mergeAttributes([{ key: "size", value: "S" }], [size("XL")])).toEqual([{ key: "size", value: "XL" }]);
    expect(mergeAttributes([], [{ key: CUSTOM_AXIS, label: "Длина", value: "60 см" }])).toEqual([
      { key: "Длина", value: "60 см" },
    ]);
  });
});

describe("слова вариантов на всех языках", () => {
  const CAB = [
    "heading",
    "hint",
    "empty",
    "addHeading",
    "add",
    "save",
    "saved",
    "pickAxes",
    "axesFixed",
    "customAxis",
    "customAxisPlaceholder",
    "gtin",
    "gtinHint",
    "goesLive",
    "goesDraft",
    "live",
    "draftRow",
    "full",
    "ownHeading",
    "ofModel",
    "inherits",
  ];
  const FAILS = [
    "unauth",
    "forbidden",
    "not_found",
    "parent_is_variant",
    "axes_required",
    "axes_too_many",
    "axes_mismatch",
    "value_required",
    "value_too_long",
    "label_required",
    "variant_duplicate",
    "too_many_variants",
    "gtin_invalid",
    "gtin_taken",
    "gtin_taken_draft",
    "daily_limit",
  ];

  for (const locale of SUPPORTED_LOCALES) {
    it(`${locale}: у каждого отказа и каждой подписи есть слова`, () => {
      const m = messages(locale);
      for (const key of CAB) {
        expect(at(m, `cabinetProducts.variants.${key}`), `cabinetProducts.variants.${key} (${locale})`).toBeTypeOf("string");
      }
      for (const key of FAILS) {
        expect(at(m, `cabinetProducts.variants.error.${key}`), `variants.error.${key} (${locale})`).toBeTypeOf("string");
      }
      for (const key of ["count", "choose", "model"]) {
        expect(at(m, `products.variants.${key}`), `products.variants.${key} (${locale})`).toBeTypeOf("string");
      }
    });
  }
});

describe("ось видов — заповедная (слайс DY)", () => {
  const base = { axes: [] as { key: string }[], existing: [] as { id: string; values: never[] }[] };

  it("значение вида берётся из закрытого списка, а не со слов продавца", () => {
    const bad = checkVariantValues({
      ...base,
      values: [{ key: "format", value: "zoom" }],
      allowedFormats: ["onsite", "online"],
    });
    expect(bad).toEqual({ ok: false, reason: "format_invalid" });
  });

  it("вид, не разрешённый направлением, отвергается вслух", () => {
    const bad = checkVariantValues({
      ...base,
      values: [{ key: "format", value: "online" }],
      allowedFormats: ["onsite"],
    });
    expect(bad).toEqual({ ok: false, reason: "format_not_allowed" });
  });

  it("разрешённый вид принимается", () => {
    const ok = checkVariantValues({
      ...base,
      values: [{ key: "format", value: "course" }],
      allowedFormats: ["onsite", "online", "course"],
    });
    expect(ok.ok).toBe(true);
  });

  it("без списка разрешённых видов ось видов не заводится вовсе", () => {
    const bad = checkVariantValues({ ...base, values: [{ key: "format", value: "onsite" }] });
    expect(bad).toEqual({ ok: false, reason: "format_not_allowed" });
  });

  it("обычная ось списка видов не требует", () => {
    const ok = checkVariantValues({ ...base, values: [{ key: "size", value: "M" }] });
    expect(ok.ok).toBe(true);
  });
});

describe("переопределение ядра во вкладке вида (критерий 4 ТЗ)", () => {
  const core = {
    brand: "Sangita",
    manufacturerName: null,
    description: "Хатха-йога для начинающих",
    usage: null,
    ingredients: null,
    attributes: [],
    photos: [{ url: "/uploads/products/a.jpg" }],
    videoUrl: null,
    documents: [],
  };

  it("своё непустое значение вида названо полем", () => {
    const own = { ...core, description: "То же занятие в прямом эфире", photos: [] };
    expect(overriddenFields(own, core)).toEqual(["description"]);
  });

  it("унаследованное значение переопределением не считается", () => {
    expect(overriddenFields({ ...core, photos: [] }, core)).toEqual([]);
  });

  it("у модели переопределять нечего", () => {
    expect(overriddenFields(core, null)).toEqual([]);
  });
});

describe("имя вида читается словами, а не ключом (находка живого прогона DY)", () => {
  it("подпись значения подставляется, когда её дали", () => {
    const values = [{ key: "format", value: "onsite" }];
    const words = (v: { key: string; value: string }) => (v.value === "onsite" ? "В студии" : v.value);
    expect(variantName("Хатха-йога", values, words)).toBe("Хатха-йога · В студии");
  });

  it("без подписи значение идёт как есть: у размера оно и есть слово", () => {
    expect(variantName("Чай", [{ key: "size", value: "100 г" }])).toBe("Чай · 100 г");
  });
});
