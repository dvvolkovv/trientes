/**
 * Границы слайса DG: тип позиции, шаблон атрибутов и уровни полноты L1–L4 (ТЗ WPP,
 * разделы 4 и 5).
 *
 * Тест на слова обязателен: подпись поля шаблона видит продавец на своём языке, и поле
 * без перевода выходит на сайт английским ключом (`netWeight`) — та же болезнь, которую
 * уборка AU чинила по всему интерфейсу.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SUPPORTED_LOCALES } from "@/lib/locales";
import { PRODUCT_KINDS, countsPieces, kindSpec, unitsForKind } from "@/lib/products/kinds";
import {
  ALL_ATTR_KEYS,
  ALL_ATTR_OPTIONS,
  badTemplateAttr,
  checkAttrValue,
  missingTemplateFields,
  templateFor,
} from "@/lib/products/templates";
import { passportLevel, type LevelInput } from "@/lib/products/level";
import { OFFER_UNITS } from "@/lib/products/offers-rules";

function messages(locale: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8"));
}

function at(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, key) => (acc as Record<string, unknown> | undefined)?.[key], obj);
}

const base: LevelInput = {
  kind: "GOODS",
  category: "other",
  name: "Thing",
  description: "x".repeat(200),
  photoCount: 1,
  documentCount: 1,
  usage: "store dry",
  hasOrigin: true,
  // Шаблон товара спрашивает модель, вес и страну: без них паспорт честно стоит на L1.
  attributes: [
    { key: "model", value: "Y" },
    { key: "weight", value: "300", unit: "g" },
    { key: "countryOfOrigin", value: "AT" },
  ],
  attestations: 0,
};

describe("типы позиции", () => {
  it("у каждого типа есть единицы, и все они из общего списка предложения", () => {
    for (const kind of PRODUCT_KINDS) {
      const units = unitsForKind(kind);
      expect(units.length).toBeGreaterThan(0);
      for (const u of units) expect(OFFER_UNITS as readonly string[]).toContain(u);
    }
  });

  it("штуками считается только товар: у занятия места считает расписание, которого нет", () => {
    expect(countsPieces("GOODS")).toBe(true);
    expect(countsPieces("CLASS")).toBe(false);
    expect(countsPieces("SERVICE")).toBe(false);
  });

  it("незнакомый тип читается как товар, а не ломает страницу", () => {
    expect(kindSpec("NOPE").key).toBe("GOODS");
    expect(unitsForKind("")).toEqual(unitsForKind("GOODS"));
  });
});

describe("шаблон атрибутов", () => {
  it("категория сильнее типа: общий ключ не дублируется", () => {
    const keys = templateFor("CLASS", "health").map((f) => f.key);
    expect(keys.filter((k) => k === "contraindications")).toHaveLength(1);
  });

  it("шаблон занятия несёт минимум из раздела 11 ТЗ", () => {
    const keys = templateFor("CLASS", "services").map((f) => f.key);
    // `format` из шаблона ушёл в слайсе DY: вид стал осью паспорта, и держать оба
    // значило бы иметь двух авторов одного факта — продавец объявил бы вид «онлайн» и
    // характеристику «в студии» (правило BI).
    for (const k of ["style", "level", "duration", "capacity", "forWhom"]) expect(keys).toContain(k);
  });

  it("число проверяется числом, закрытый список — своим значением", () => {
    const num = templateFor("CLASS", "services").find((f) => f.key === "duration")!;
    expect(checkAttrValue(num, "60")).toBe(true);
    expect(checkAttrValue(num, "60,5")).toBe(true);
    expect(checkAttrValue(num, "час")).toBe(false);
    // Пустое значение годно: незаполненное поле не ошибка, оно просто не заполнено.
    expect(checkAttrValue(num, "")).toBe(true);

    const sel = templateFor("CLASS", "services").find((f) => f.key === "level")!;
    expect(checkAttrValue(sel, "beginner")).toBe(true);
    expect(checkAttrValue(sel, "лёгкий")).toBe(false);
  });

  it("негодная строка называется ключом, а не молча выбрасывается", () => {
    expect(badTemplateAttr("CLASS", "services", [{ key: "duration", value: "час" }])).toBe("duration");
    expect(badTemplateAttr("CLASS", "services", [{ key: "duration", value: "60" }])).toBeNull();
    // Своя пара шаблоном не проверяется: у неё нет поля, с которым сверяться.
    expect(badTemplateAttr("GOODS", "other", [{ key: "своё", value: "что угодно" }])).toBeNull();
  });

  it("недостающими считаются и пустые значения, и отсутствующие строки", () => {
    const missing = missingTemplateFields("CLASS", "services", [{ key: "style", value: " " }], 2);
    expect(missing).toContain("style");
    expect(missing).toContain("level");
  });
});

describe("уровни полноты", () => {
  it("без имени, категории и кадра уровня нет вовсе: ноль, а не L1", () => {
    const r = passportLevel({ ...base, name: "", category: "", photoCount: 0 });
    expect(r.level).toBe(0);
    expect(r.next).toBe(1);
    expect(r.missingForNext).toEqual(["name", "category", "photo"]);
  });

  it("короткое описание держит паспорт на L1", () => {
    const r = passportLevel({ ...base, description: "короткая строка" });
    expect(r.level).toBe(1);
    expect(r.next).toBe(2);
    expect(r.missingForNext).toContain("description");
  });

  it("описание и поля шаблона дают L2, дальше просят происхождение и документ", () => {
    const r = passportLevel({ ...base, hasOrigin: false, documentCount: 0, usage: null });
    expect(r.level).toBe(2);
    expect(r.next).toBe(3);
    expect(r.missingForNext).toEqual(expect.arrayContaining(["origin", "document", "usageRules"]));
  });

  it("поле второго уровня не повторяется требованием третьего", () => {
    const r = passportLevel({ ...base, kind: "CLASS", category: "services" });
    expect(r.byLevel[2]).toContain("attr:style");
    expect(r.byLevel[3]).not.toContain("attr:style");
  });

  it("полный паспорт останавливается на L3: подтверждения эксперта не выдаёт никто", () => {
    const r = passportLevel(base);
    expect(r.level).toBe(3);
    expect(r.next).toBe(4);
    expect(r.missingForNext).toEqual(["attestation"]);
  });

  it("подтверждение эксперта даёт L4 и закрывает лестницу", () => {
    const r = passportLevel({ ...base, attestations: 1 });
    expect(r.level).toBe(4);
    expect(r.next).toBeNull();
    expect(r.missingForNext).toEqual([]);
  });

  it("документ без описания уровня не поднимает: ступень берётся целиком", () => {
    const r = passportLevel({ ...base, description: "мало", documentCount: 3 });
    expect(r.level).toBe(1);
  });
});

describe("слова на всех языках", () => {
  const LEVEL_CODES = ["name", "category", "photo", "description", "origin", "document", "usageRules", "attestation"];
  const unitsUsed = Array.from(
    new Set(
      PRODUCT_KINDS.flatMap((k) =>
        ["other", "food", "drinks", "electronics", "clothing", "beauty", "health", "auto", "materials", "home", "industrial", "agriculture", "services"].flatMap(
          (c) => templateFor(k, c).map((f) => f.unit).filter((u): u is string => Boolean(u)),
        ),
      ),
    ),
  );

  for (const locale of SUPPORTED_LOCALES) {
    it(`${locale}: тип, уровень, поле шаблона и единица названы словами`, () => {
      const m = messages(locale);
      for (const kind of PRODUCT_KINDS) {
        expect(at(m, `products.kind.${kind}`), `products.kind.${kind}`).toBeTypeOf("string");
        expect(at(m, `products.kindAbout.${kind}`), `products.kindAbout.${kind}`).toBeTypeOf("string");
      }
      for (const n of [0, 1, 2, 3, 4]) expect(at(m, `products.level.name.${n}`)).toBeTypeOf("string");
      for (const code of LEVEL_CODES) {
        expect(at(m, `products.levelMissing.${code}`), `levelMissing.${code}`).toBeTypeOf("string");
      }
      for (const key of ALL_ATTR_KEYS) {
        expect(at(m, `products.attr.${key}`), `products.attr.${key} (${locale})`).toBeTypeOf("string");
      }
      for (const { key, option } of ALL_ATTR_OPTIONS) {
        expect(at(m, `products.attrOption.${key}.${option}`), `attrOption.${key}.${option}`).toBeTypeOf("string");
      }
      for (const unit of unitsUsed) {
        expect(at(m, `products.attrUnit.${unit}`), `attrUnit.${unit} (${locale})`).toBeTypeOf("string");
      }
      for (const unit of OFFER_UNITS) expect(at(m, `offers.units.${unit}`), `units.${unit}`).toBeTypeOf("string");
    });
  }

  it("слов для исчезнувших полей шаблона не осталось", () => {
    const m = messages("en");
    const prose = Object.keys((at(m, "products.attr") ?? {}) as Record<string, unknown>);
    for (const key of prose) expect(ALL_ATTR_KEYS, `products.attr.${key} — поля такого нет`).toContain(key);
  });
});
