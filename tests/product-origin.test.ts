/**
 * Блок «Происхождение» (ТЗ WPP 5, слайс FE): сырьё и цепочка поставки.
 *
 * Границы здесь две. Первая — разбор: пустая строка целиком пропускается (человек нажал
 * «добавить» и не стал заполнять), а строка с чем-нибудь, но без названия материала или
 * без этапа, отвергается **вслух**: на экране она читалась бы как «происхождение не
 * указано» (приём `size_row_empty` в FB). Вторая — слова: у каждого этапа обязана быть
 * подпись и в кабинете, и на карточке покупателя, иначе экран печатает ключ (болезни DG,
 * DJ, BF).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  MAX_MATERIALS,
  originApplies,
  MAX_SUPPLY_STEPS,
  SUPPLY_STAGES,
  asMaterials,
  asSupplyChain,
  hasOriginFacts,
  parseMaterials,
  parseSupplyChain,
} from "@/lib/products/origin";
import { BLOCK_FIELDS, blockOfField } from "@/lib/products/blocks";
import { validateProductInput } from "@/lib/products/validate";

describe("сырьё", () => {
  it("пусто — это пустой список, а не отказ", () => {
    for (const raw of [null, undefined, "", []]) {
      const r = parseMaterials(raw);
      expect(r.ok && r.value).toEqual([]);
    }
  });

  it("пустая строка целиком пропускается, а недозаполненная отвергается вслух", () => {
    const skipped = parseMaterials([{ material: "", country: "", supplier: "", note: "" }]);
    expect(skipped.ok && skipped.value).toEqual([]);
    const empty = parseMaterials([{ material: "", country: "IT" }]);
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.reason).toBe("origin_row_empty");
  });

  it("страна приводится к верхнему регистру, негодная отвергается", () => {
    const ok = parseMaterials([{ material: "Cotton", country: "it" }]);
    expect(ok.ok && ok.value[0].country).toBe("IT");
    const bad = parseMaterials([{ material: "Cotton", country: "ZZ" }]);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.reason).toBe("origin_country_invalid");
  });

  it("необязательные поля отсутствуют, а не стоят пустыми строками", () => {
    const r = parseMaterials([{ material: "Linen" }]);
    expect(r.ok && r.value[0]).toEqual({ material: "Linen" });
  });

  it("потолок и слишком длинные значения — отказ", () => {
    const many = parseMaterials(Array.from({ length: MAX_MATERIALS + 1 }, () => ({ material: "x" })));
    expect(many.ok).toBe(false);
    if (!many.ok) expect(many.reason).toBe("origin_too_many");
    const long = parseMaterials([{ material: "x".repeat(61) }]);
    expect(long.ok).toBe(false);
    if (!long.ok) expect(long.reason).toBe("origin_rows_invalid");
  });

  it("не список — отказ, а не молчание", () => {
    const r = parseMaterials({ material: "Cotton" });
    expect(r.ok).toBe(false);
  });
});

describe("цепочка поставки", () => {
  it("незнакомый этап — отказ, а не молчаливый пропуск", () => {
    const r = parseSupplyChain([{ stage: "teleport" }]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("supply_stage_invalid");
  });

  it("порядок шагов сохраняется, повтор этапа законен", () => {
    const r = parseSupplyChain([
      { stage: "production", country: "IT" },
      { stage: "raw", country: "IN" },
      { stage: "production", country: "PT" },
    ]);
    expect(r.ok && r.value.map((s) => `${s.stage}:${s.country}`)).toEqual([
      "production:IT",
      "raw:IN",
      "production:PT",
    ]);
  });

  it("шаг без этапа отвергается вслух, пустой целиком пропускается", () => {
    const empty = parseSupplyChain([{ stage: "", country: "IT" }]);
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.reason).toBe("origin_row_empty");
    const skipped = parseSupplyChain([{ stage: "", country: "", company: "", note: "" }]);
    expect(skipped.ok && skipped.value).toEqual([]);
  });

  it("потолок шагов — отказ", () => {
    const r = parseSupplyChain(Array.from({ length: MAX_SUPPLY_STEPS + 1 }, () => ({ stage: "qc" })));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("origin_too_many");
  });

  it("негодная запись читается как «ничего нет», а не роняет показ", () => {
    expect(asMaterials("мусор")).toEqual([]);
    expect(asSupplyChain([{ stage: "nope" }])).toEqual([]);
  });
});

describe("раздела без единого факта не бывает", () => {
  const none = { materials: [], supplyChain: [] };
  it("пусто — раздел не показывается", () => {
    expect(hasOriginFacts(none)).toBe(false);
    expect(hasOriginFacts({ ...none, manufacturer: "   " })).toBe(false);
  });

  it("хозяин паспорта раздела не открывает: он уже назван в шапке карточки", () => {
    // Правило CV «один факт — одно место»: вторая строка о том же предприятии ниже
    // читалась бы как второе утверждение.
    expect(hasOriginFacts({ ...none, ownerName: "Acme GmbH" } as never)).toBe(false);
  });
  it("любой факт открывает раздел", () => {
    expect(hasOriginFacts({ ...none, manufacturer: "Acme" })).toBe(true);
    expect(hasOriginFacts({ ...none, country: "IT" })).toBe(true);
    expect(hasOriginFacts({ ...none, materials: [{ material: "Cotton" }] })).toBe(true);
    expect(hasOriginFacts({ ...none, supplyChain: [{ stage: "qc" }] })).toBe(true);
  });
});

describe("у кого происхождение бывает", () => {
  it("только у товара: у занятия и услуги сырья и цепочки не бывает", () => {
    expect(originApplies("GOODS")).toBe(true);
    for (const kind of ["SERVICE", "CLASS", "BOOKING", "PASS", "DIGITAL", "nope"]) {
      expect(originApplies(kind), kind).toBe(false);
    }
  });
});

describe("блок прав", () => {
  it("происхождение доверено своему блоку, а не создателю карточки", () => {
    for (const field of ["manufacturerName", "originCountry", "materials", "supplyChain"]) {
      expect(blockOfField(field), field).toBe("origin");
    }
    // HS-код остаётся в «Основном»: это код классификации для таможни, а не
    // утверждение о происхождении.
    expect(blockOfField("hsCode")).toBe("general");
    expect(BLOCK_FIELDS.general).not.toContain("originCountry");
  });
});

describe("паспорт целиком", () => {
  const base = { name: "Shirt", category: "clothing", kind: "GOODS", description: "", language: "en" };

  it("происхождение проходит сквозь проверку паспорта", () => {
    const r = validateProductInput({
      ...base,
      materials: [{ material: "Cotton", country: "in", supplier: "Mill Ltd" }],
      supplyChain: [{ stage: "production", country: "pt", company: "Factory" }],
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.materials).toEqual([{ material: "Cotton", country: "IN", supplier: "Mill Ltd" }]);
      expect(r.data.supplyChain).toEqual([{ stage: "production", country: "PT", company: "Factory" }]);
    }
  });

  it("негодный этап валит сохранение целиком, а не теряет шаг молча", () => {
    const r = validateProductInput({ ...base, supplyChain: [{ stage: "nope" }] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("supply_stage_invalid");
  });
});

describe("слова", () => {
  const en = JSON.parse(readFileSync(join(process.cwd(), "messages/en.json"), "utf8")) as Record<
    string,
    Record<string, Record<string, unknown>>
  >;

  it("у каждого этапа есть подпись в кабинете и на карточке", () => {
    const cabinet = en.cabinetProducts.supplyStage as Record<string, string>;
    const card = (en.products.origin as Record<string, Record<string, string>>).stage;
    for (const stage of SUPPLY_STAGES) {
      expect(cabinet[stage], stage).toBeTruthy();
      expect(card[stage], stage).toBeTruthy();
    }
    // Слов для исчезнувших этапов быть не должно: реестр закрыт, и лишняя строка
    // означала бы, что этап убрали, а подпись забыли.
    expect(Object.keys(cabinet).sort()).toEqual([...SUPPLY_STAGES].sort());
    expect(Object.keys(card).sort()).toEqual([...SUPPLY_STAGES].sort());
  });

  it("у каждого отказа разбора свои слова", () => {
    const errors = en.cabinetProducts.error as Record<string, string>;
    for (const reason of [
      "origin_rows_invalid",
      "origin_too_many",
      "origin_row_empty",
      "origin_country_invalid",
      "supply_stage_invalid",
    ]) {
      expect(errors[reason], reason).toBeTruthy();
    }
  });

  it("у блока есть название", () => {
    expect((en.cabinetProducts.blocks as Record<string, string>).origin).toBeTruthy();
  });
});
