/**
 * Фильтры каталога (слайс EB): вид на входе, поля шаблона, язык, цена, кэшбэк.
 *
 * Граница тут в двух вещах. Первая — **негодное значение отбором не становится**: адрес
 * правят руками, и подставленный `attr.level=hacker` не должен ни отбирать, ни ронять
 * страницу (правило DC). Вторая — **фильтром годится только закрытый список**: свободная
 * строка и число фильтром не бывают, иначе отбор молча врал бы о том, что нашёл.
 */
import { describe, expect, it } from "vitest";
import {
  ATTR_PARAM_PREFIX,
  MAX_ATTR_FILTERS,
  catalogTemplateFields,
  filterableFields,
  hasAnyFilter,
  parseCatalogFilters,
  parseLanguageFilter,
  priceNeedsCurrency,
} from "@/lib/products/filters";
import { templateFor, templateForPartial } from "@/lib/products/templates";
import en from "../messages/en.json";

const classFields = catalogTemplateFields({ kind: "CLASS" });
const parse = (raw: Record<string, string | string[] | undefined>) => parseCatalogFilters(raw, classFields);

describe("поля шаблона как фильтры", () => {
  it("без типа, категории и направления фильтров шаблона нет", () => {
    expect(catalogTemplateFields({})).toEqual([]);
  });

  it("закрытый список берём, свободную строку и число — нет", () => {
    expect(classFields.map((f) => f.key)).toContain("level");
    expect(classFields.every((f) => f.type === "select" && (f.options?.length ?? 0) > 0)).toBe(true);
    // «стиль» и «длительность» у занятия есть, но фильтром они не годятся.
    expect(classFields.map((f) => f.key)).not.toContain("style");
    expect(classFields.map((f) => f.key)).not.toContain("duration");
  });

  it("тип берётся из выбранного вида, когда его не назвали прямо", () => {
    expect(catalogTemplateFields({ format: "onsite" }).map((f) => f.key)).toContain("level");
    // Видеокурс — цифровой товар, и спрашивают у него другое.
    expect(catalogTemplateFields({ format: "course" }).map((f) => f.key)).toContain("licenseType");
  });

  it("своё поле направления идёт фильтром со своими словами", () => {
    const fields = catalogTemplateFields({
      rubricFields: [{ key: "custom_pool", type: "select", options: ["25", "50"], level: 2, label: "Дорожка" }],
    });
    expect(fields.map((f) => f.key)).toEqual(["custom_pool"]);
    expect(fields[0]?.label).toBe("Дорожка");
  });

  it("шаблон по частям не подставляет товар за человека", () => {
    expect(templateForPartial(null, null, [])).toEqual([]);
    // А у заведения паспорта тип всегда есть: неизвестный читается как товар.
    expect(templateFor("NOPE", "other").map((f) => f.key)).toContain("model");
  });

  it("фильтром годится только закрытый список с непустым набором значений", () => {
    expect(
      filterableFields([
        { key: "a", type: "select", options: [], level: 2 },
        { key: "b", type: "select", options: ["x"], level: 2 },
        { key: "c", type: "text", level: 2 },
      ]).map((f) => f.key),
    ).toEqual(["b"]);
  });
});

describe("разбор отбора из адреса", () => {
  it("вид принимается свой, выдуманный — это «без отбора»", () => {
    expect(parse({ format: "online" }).format).toBe("online");
    expect(parse({ format: "teleport" }).format).toBeNull();
    expect(parse({}).format).toBeNull();
  });

  it("значение поля шаблона проверяется по его же списку", () => {
    expect(parse({ [`${ATTR_PARAM_PREFIX}level`]: "beginner" }).attrs).toEqual([{ key: "level", value: "beginner" }]);
    expect(parse({ [`${ATTR_PARAM_PREFIX}level`]: "hacker" }).attrs).toEqual([]);
    // Поля, которого каталог не показывает, в отборе быть не может.
    expect(parse({ [`${ATTR_PARAM_PREFIX}memory`]: "128" }).attrs).toEqual([]);
  });

  it("полей шаблона принимаем не больше потолка", () => {
    const fields = Array.from({ length: MAX_ATTR_FILTERS + 2 }, (_, i) => ({
      key: `k${i}`,
      type: "select" as const,
      options: ["y"],
      level: 2 as const,
    }));
    const raw = Object.fromEntries(fields.map((f) => [`${ATTR_PARAM_PREFIX}${f.key}`, "y"]));
    expect(parseCatalogFilters(raw, fields).attrs).toHaveLength(MAX_ATTR_FILTERS);
  });

  it("язык — код паспорта, а не что угодно", () => {
    expect(parseLanguageFilter("cs")).toBe("cs");
    expect(parseLanguageFilter("pt-BR")).toBe("pt-BR");
    expect(parseLanguageFilter("русский")).toBeNull();
    expect(parseLanguageFilter("en-US-x")).toBeNull();
  });

  it("цена без валюты условием не является, и об этом говорится вслух", () => {
    expect(parse({ priceMax: "20" }).priceMax).toBeNull();
    expect(priceNeedsCurrency({ priceMax: "20" })).toBe(true);
    const ok = parse({ priceMax: "20,50", cur: "eur" });
    expect(ok.priceMax).toBe(20.5);
    expect(ok.priceCurrency).toBe("EUR");
    expect(priceNeedsCurrency({ priceMax: "20", cur: "eur" })).toBe(false);
    // Валюты, которой у цен не бывает, нет и в отборе.
    expect(parse({ priceMax: "20", cur: "BTC" }).priceCurrency).toBeNull();
    // Негодное число — не повод говорить про валюту.
    expect(priceNeedsCurrency({ priceMax: "дешево" })).toBe(false);
  });

  it("кэшбэк — ровно отметка, а не число", () => {
    expect(parse({ cashback: "1" }).cashbackOnly).toBe(true);
    expect(parse({ cashback: "0" }).cashbackOnly).toBe(false);
    expect(parse({}).cashbackOnly).toBe(false);
  });

  it("кнопка «сбросить» появляется от любого отбора", () => {
    expect(hasAnyFilter(parse({}))).toBe(false);
    expect(hasAnyFilter(parse({ format: "course" }))).toBe(true);
    expect(hasAnyFilter(parse({ cashback: "1" }))).toBe(true);
    expect(hasAnyFilter(parse({ lang: "ru" }))).toBe(true);
  });
});

describe("слова", () => {
  it("у каждого фильтра есть подпись", () => {
    const f = (en as { products: { filters: Record<string, string> } }).products.filters;
    for (const key of [
      "allFormats",
      "language",
      "anyLanguage",
      "priceMax",
      "currency",
      "currencyNeeded",
      "cashback",
      "reset",
    ]) {
      expect(f[key], key).toBeTruthy();
    }
  });

  it("у каждого шага и ветки есть подпись (слайс FW)", () => {
    const p = (en as { products: { steps: Record<string, string>; branch: Record<string, string>; scope: Record<string, string> } }).products;
    for (const key of ["branch", "section", "direction", "style", "change", "refine", "any"]) {
      expect(p.steps[key], `steps.${key}`).toBeTruthy();
    }
    for (const key of ["goods", "services"]) expect(p.branch[key], `branch.${key}`).toBeTruthy();
    for (const key of ["here", "world", "near", "guess", "pickCountry", "city", "wholeCountry", "note", "locating", "denied", "change"]) {
      expect(p.scope[key], `scope.${key}`).toBeTruthy();
    }
  });

  it("слов, объясняющих устройство платформы, в каталоге нет (решение FW)", () => {
    const p = (en as { products: Record<string, unknown> }).products;
    expect(p.subtitle).toBeUndefined();
    expect((p.filters as Record<string, string>).formatNote).toBeUndefined();
    expect((p.filters as Record<string, string>).cashbackNote).toBeUndefined();
  });
});
