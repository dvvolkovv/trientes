import { describe, expect, it } from "vitest";
import {
  CATEGORY_TCC,
  categoriesForPrefix,
  childTcc,
  formatTcc,
  formatTrientesNo,
  luhnDigit,
  parseTccQuery,
  parseTrientesNo,
  productTcc,
  sectionTcc,
} from "@/lib/classification/tcc";
import { PRODUCT_CATEGORIES } from "@/lib/products/categories";

describe("код класса TCC (слайс JV)", () => {
  it("раздел, направление и вид собираются из родителя", () => {
    const sec = sectionTcc("G", 5);
    expect(sec).toBe("G05000000");
    const dir = childTcc(sec, "DIRECTION", 12);
    expect(dir).toBe("G05012000");
    expect(childTcc(dir, "STYLE", 3)).toBe("G05012003");
    expect(formatTcc("G05012003")).toBe("G05.012.003");
  });

  it("переполнение уровня — отказ, а не чужой код", () => {
    expect(() => sectionTcc("G", 100)).toThrow("tcc_full");
    expect(() => childTcc("G05000000", "DIRECTION", 1000)).toThrow("tcc_full");
  });

  it("набранное начало кода прощает регистр и знаки, нули хвоста отрезаются", () => {
    expect(parseTccQuery("g05")).toBe("G05");
    expect(parseTccQuery("G05.012")).toBe("G05012");
    expect(parseTccQuery("G05 012 003")).toBe("G05012003");
    expect(parseTccQuery("G05.000.000")).toBe("G05");
    expect(parseTccQuery("G00")).toBeNull();
    expect(parseTccQuery("чай")).toBeNull();
    expect(parseTccQuery("12345678")).toBeNull();
  });

  it("у каждой группы каталога свой код, и коды не повторяются", () => {
    for (const c of PRODUCT_CATEGORIES) expect(CATEGORY_TCC[c]).toMatch(/^C\d{2}000000$/);
    expect(new Set(Object.values(CATEGORY_TCC)).size).toBe(PRODUCT_CATEGORIES.length);
    expect(categoriesForPrefix("C01")).toEqual(["food"]);
  });

  it("позиция берёт код вида, направления или группы каталога", () => {
    const byId = new Map([
      ["d", { parentId: "s", tccCode: "G01001000" }],
      ["st", { parentId: "d", tccCode: "G01001002" }],
    ]);
    expect(productTcc("d", ["st"], "food", byId)).toBe("G01001002");
    expect(productTcc("d", [], "food", byId)).toBe("G01001000");
    expect(productTcc(null, [], "food", byId)).toBe("C01000000");
    expect(productTcc(null, [], "nonsense", byId)).toBeNull();
  });
});

describe("номер позиции Trientes", () => {
  it("контрольная цифра Луна", () => {
    expect(luhnDigit("7992739871")).toBe(3);
  });

  it("номер печатается и читается обратно", () => {
    const s = formatTrientesNo(42);
    expect(s).toMatch(/^TRP-0000042-\d$/);
    expect(parseTrientesNo(s)).toEqual({ kind: "P", n: 42 });
    expect(parseTrientesNo(s.toLowerCase().replace(/-/g, " "))).toEqual({ kind: "P", n: 42 });
    expect(parseTrientesNo(formatTrientesNo(7, "M"))).toEqual({ kind: "M", n: 7 });
  });

  it("опечатка в одной цифре ловится", () => {
    const s = formatTrientesNo(42);
    const broken = s.replace("0000042", "0000043");
    expect(parseTrientesNo(broken)).toBe("bad_check");
    expect(parseTrientesNo("чай")).toBeNull();
  });
});
