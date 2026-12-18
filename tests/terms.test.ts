import { describe, expect, it } from "vitest";
import { parseTermsItems, isSingleton, TERMS_ITEM_KEYS } from "@/lib/terms/items";
import { checkAgainstMinimum, suggestTermsItems } from "@/lib/terms/legal-minimum";
import { draftDiffers, hasAnyRule, readSnapshot, draftFromCompany } from "@/lib/terms/read";
import en from "../messages/en.json";

/**
 * Правила продажи продавца (слайс HC, ТЗ «Правила продажи»).
 *
 * Главное, что здесь охраняется: законный минимум страны **не сохраняет** правила
 * хуже закона (пункт 3 ТЗ дословно) — и проверяет при этом только меняющееся
 * значение, иначе ужесточение запрёт живым предприятиям правку соседнего поля
 * (приём `cashbackWithinLimits` в ES).
 */
describe("parseTermsItems", () => {
  it("пустая строка пунктом не является и молча пропускается", () => {
    const r = parseTermsItems([{ key: "exceptions", text: "" }, { key: "delivery", text: " " }]);
    expect(r.ok && r.value).toEqual([]);
  });

  it("незнакомый ключ с текстом — отказ, а не тихое выбрасывание", () => {
    const r = parseTermsItems([{ key: "nope", text: "что-то важное" }]);
    expect(r).toEqual({ ok: false, reason: "item_key_invalid" });
  });

  it("свой пункт без названия не принимается", () => {
    expect(parseTermsItems([{ key: "custom", text: "текст" }])).toEqual({
      ok: false,
      reason: "item_title_required",
    });
  });

  it("повтор пункта, который бывает один, отвергается", () => {
    const r = parseTermsItems([
      { key: "delivery", text: "раз" },
      { key: "delivery", text: "два" },
    ]);
    expect(r).toEqual({ ok: false, reason: "item_duplicate" });
  });

  it("своих пунктов бывает несколько", () => {
    const r = parseTermsItems([
      { key: "custom", title: "Обмен", text: "раз" },
      { key: "custom", title: "Самовывоз", text: "два" },
    ]);
    expect(r.ok && r.value).toHaveLength(2);
    expect(isSingleton("custom")).toBe(false);
  });
});

describe("законный минимум страны", () => {
  const at = { country: "AT", minReturnDays: 14, minWarrantyMonths: 24 };

  it("нет профиля — минимума нет: наше умолчание законом не является", () => {
    expect(checkAgainstMinimum({ returnDays: 1 }, { returnDays: null }, null)).toEqual({ ok: true });
  });

  it("меньше закона не сохраняется и называет страну с числом", () => {
    expect(checkAgainstMinimum({ returnDays: 7 }, { returnDays: null }, at)).toEqual({
      ok: false,
      reason: "return_below_minimum",
      country: "AT",
      minimum: 14,
    });
  });

  it("лучше закона — можно", () => {
    expect(checkAgainstMinimum({ returnDays: 30 }, { returnDays: null }, at)).toEqual({ ok: true });
  });

  it("пустое значение минимумом не меряется: «не названо» и «меньше закона» — разные вещи", () => {
    expect(checkAgainstMinimum({ returnDays: null }, { returnDays: 7 }, at)).toEqual({ ok: true });
  });

  it("прежнее значение, которого не трогали, охранник не проверяет", () => {
    // У живых предприятий сроки стоят с BN и EJ: правка соседнего поля не должна
    // упираться в минимум, заведённый позже.
    expect(checkAgainstMinimum({ returnDays: 7 }, { returnDays: 7 }, at)).toEqual({ ok: true });
    expect(checkAgainstMinimum({ warrantyMonths: 12 }, { warrantyMonths: 12 }, at)).toEqual({ ok: true });
  });

  it("гарантия меряется своим минимумом", () => {
    expect(checkAgainstMinimum({ warrantyMonths: 6 }, { warrantyMonths: null }, at)).toEqual({
      ok: false,
      reason: "warranty_below_minimum",
      country: "AT",
      minimum: 24,
    });
  });
});

describe("шаблон по роду занятий", () => {
  it("занятиям предлагает отмену, торговле — доставку", () => {
    expect(suggestTermsItems(["classes"]).map((i) => i.key)).toEqual(["exceptions", "classCancel", "cryptoRefund"]);
    expect(suggestTermsItems(["goods"]).map((i) => i.key)).toEqual(["exceptions", "delivery", "cryptoRefund"]);
  });

  it("шаблон заполняет пункты, а текста за продавца не пишет", () => {
    for (const item of suggestTermsItems(["goods", "classes"])) expect(item.text).toBe("");
  });
});

describe("черновик и версия", () => {
  const draft = { returnDays: 14, returnPolicy: null, items: [] };

  it("пустой документ версией не становится", () => {
    expect(hasAnyRule({ returnDays: null, returnPolicy: " ", items: [] })).toBe(false);
    expect(hasAnyRule(draft)).toBe(true);
  });

  it("правка видна как «есть неопубликованные правки»", () => {
    expect(draftDiffers(draft, { returnDays: 14, returnPolicy: null, items: [] })).toBe(false);
    expect(draftDiffers({ ...draft, returnDays: 30 }, { returnDays: 14, returnPolicy: null, items: [] })).toBe(true);
  });

  it("снимок разбирается тем же кодом, что принимает форму", () => {
    const snap = readSnapshot({ returnDays: 14, returnPolicy: "текст", items: [{ key: "delivery", text: "раз" }] });
    expect(snap?.items).toEqual([{ key: "delivery", title: null, text: "раз" }]);
    expect(readSnapshot({ items: [{ key: "nope", text: "x" }] })).toBeNull();
  });

  it("негодный набор пунктов в базе читается как пустой, а не роняет кабинет", () => {
    expect(draftFromCompany({ returnDays: null, returnPolicy: null, saleTermsItems: "мусор" }).items).toEqual([]);
  });
});

describe("слова", () => {
  const dict = en as Record<string, Record<string, unknown>>;

  it("у каждого пункта есть подпись и подсказка, и ни одной лишней", () => {
    const item = dict.cabinetTerms.item as Record<string, string>;
    const hint = dict.cabinetTerms.itemHint as Record<string, string>;
    expect(Object.keys(item).sort()).toEqual([...TERMS_ITEM_KEYS].sort());
    expect(Object.keys(hint).sort()).toEqual([...TERMS_ITEM_KEYS].sort());
  });

  it("у документа покупателя подписаны все пункты, кроме своего (его называет продавец)", () => {
    const pub = (dict.companyTerms.item as Record<string, string>) ?? {};
    expect(Object.keys(pub).sort()).toEqual(TERMS_ITEM_KEYS.filter((k) => k !== "custom").sort());
  });

  it("у отказов по законному минимуму есть слова в обеих формах", () => {
    // Форма предложения (EJ) и страновые условия (EI) печатают `t(`error.${reason}`)`,
    // и без этих ключей на экране вышел бы сам ключ (болезнь DG, DJ, BF).
    const offerErrors = (dict.offers.error as Record<string, string>) ?? {};
    for (const code of ["return_below_minimum", "warranty_below_minimum"]) {
      expect(offerErrors[code], `offers.error.${code}`).toBeTruthy();
      expect((dict.cabinetTerms.error as Record<string, string>)[code], `cabinetTerms.error.${code}`).toBeTruthy();
    }
  });

  it("документ и поле предложения зовутся разными словами (болезнь BQ)", () => {
    const docTitle = dict.cabinetTerms.title as unknown as string;
    const offerField = (dict.offers as Record<string, string>).saleRules;
    expect(docTitle).not.toBe(offerField);
  });
});
