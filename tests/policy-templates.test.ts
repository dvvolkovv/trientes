import { describe, expect, it } from "vitest";
import { parsePolicy, cashbackLimits, cashbackWithinLimits, readSettings } from "@/lib/policies/settings";
import { policyForNewPassport, policyForOffer, policyFromChoice, type PolicyRow } from "@/lib/policies/resolve";
import { policyPassportPatch } from "@/lib/policies/apply";
import { POLICY_PRESETS, PRESET_SETTINGS } from "@/lib/policies/presets";
import { emptyOfferInitial } from "@/lib/products/offer-defaults";
import { WIZARD_STEPS, wizardSteps } from "@/lib/products/wizard";
import en from "../messages/en.json";

/**
 * Политики паспорта (ТЗ WPP 19.2–19.3), слайс ES. Границы: разбор формы, цепочка
 * наследования, предел кэшбэка и слова у всего, что выходит на экран.
 */

const row = (over: Partial<PolicyRow> = {}): PolicyRow => ({
  id: "t1",
  companyId: "c1",
  name: "Шаблон",
  version: 1,
  settings: { priceMode: "FIXED" },
  isDefault: false,
  categories: [],
  archivedAt: null,
  ...over,
});

describe("разбор шаблона политик", () => {
  it("шаблон без единой настройки политикой не является", () => {
    expect(parsePolicy({ name: "Пустой", settings: {} })).toMatchObject({ reason: "settings_empty" });
  });

  it("имя обязательно", () => {
    expect(parsePolicy({ name: "  ", settings: { priceMode: "FIXED" } })).toMatchObject({ reason: "name_required" });
  });

  it("страна разом запрещённая и «с согласованием» отвергается", () => {
    const r = parsePolicy({
      name: "x",
      settings: { exportBannedCountries: ["DE"], exportReviewCountries: ["DE"] },
    });
    expect(r).toMatchObject({ reason: "country_overlap" });
  });

  it("вилка кэшбэка задом наперёд отвергается, а умолчание вне неё — тоже", () => {
    expect(parsePolicy({ name: "x", settings: { cashbackMin: 10, cashbackMax: 5 } })).toMatchObject({
      reason: "cashback_range_invalid",
    });
    // Умолчание вне своего же предела — обманка: ни одно предложение по такому шаблону
    // не сохранилось бы (правило BI).
    expect(parsePolicy({ name: "x", settings: { cashbackPercent: 20, cashbackMax: 10 } })).toMatchObject({
      reason: "cashback_range_invalid",
    });
    expect(parsePolicy({ name: "x", settings: { cashbackPercent: 5, cashbackAllowed: false } })).toMatchObject({
      reason: "cashback_range_invalid",
    });
  });

  it("ноль сроком не является: его отвергаем, а отсутствие — пустота", () => {
    expect(parsePolicy({ name: "x", settings: { returnDays: 0, priceMode: "FIXED" } })).toMatchObject({
      reason: "return_invalid",
    });
    const ok = parsePolicy({ name: "x", settings: { returnDays: "", priceMode: "FIXED" } });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.value.settings.returnDays).toBeUndefined();
  });

  it("негодные записанные настройки читаются как пустая политика, а не падают", () => {
    expect(readSettings("мусор")).toEqual({});
    expect(readSettings({ priceMode: "FIXED" })).toEqual({ priceMode: "FIXED" });
  });
});

describe("наследование", () => {
  it("шаблон категории сильнее умолчания предприятия", () => {
    const rows = [
      row({ id: "def", isDefault: true, settings: { currency: "EUR" } }),
      row({ id: "food", categories: ["food"], settings: { currency: "USD" } }),
    ];
    expect(policyForNewPassport(rows, "food").templateId).toBe("food");
    expect(policyForNewPassport(rows, "home").templateId).toBe("def");
    expect(policyForNewPassport([], "food").source).toBe("none");
  });

  it("архивный шаблон умолчанием не служит", () => {
    const rows = [row({ id: "def", isDefault: true, archivedAt: new Date() })];
    expect(policyForNewPassport(rows, null).source).toBe("none");
  });

  it("политика паспорта сильнее категории, но только своя", () => {
    const rows = [
      row({ id: "mine", settings: { currency: "GBP" } }),
      row({ id: "def", isDefault: true, settings: { currency: "EUR" } }),
    ];
    const mine = policyForOffer(rows, "c1", {
      policyId: "mine",
      policyPreset: null,
      policyVersion: 3,
      category: "food",
    });
    expect(mine.source).toBe("passport");
    expect(mine.settings.currency).toBe("GBP");
    // Чужой паспорт принадлежит миру: его политика нашу цену не назначает.
    const foreign = policyForOffer([row({ id: "def", isDefault: true, settings: { currency: "EUR" } })], "c1", {
      policyId: "someone-else",
      policyPreset: null,
      policyVersion: 1,
      category: "food",
    });
    expect(foreign.source).toBe("company");
    expect(foreign.settings.currency).toBe("EUR");
  });

  it("выбор человека: свой шаблон, готовый шаблон, ничего", () => {
    const rows = [row({ id: "mine" })];
    expect(policyFromChoice(rows, { templateId: "mine" }).templateId).toBe("mine");
    expect(policyFromChoice(rows, { preset: "retail" }).preset).toBe("retail");
    expect(policyFromChoice(rows, {}).source).toBe("none");
    expect(policyFromChoice(rows, { preset: "нет такого" }).source).toBe("none");
  });
});

describe("применение к паспорту", () => {
  it("политика заполняет только то, чего нет в форме заведения", () => {
    const patch = policyPassportPatch(policyFromChoice([], { preset: "export" }));
    expect(patch.sellerAccess).toBe("AUTHORIZED");
    expect(patch.exportClass).toBe("DUAL_USE");
    expect(patch.exportRequiresLicense).toBe(true);
    expect(patch.policyPreset).toBe("export");
    // Название, язык, категория и гарантия приходят из формы: второй автор одного
    // значения разошёлся бы с первым (правило BI).
    expect("name" in patch).toBe(false);
    expect("language" in patch).toBe(false);
    expect("warrantyMonths" in patch).toBe(false);
  });

  it("запись «по какой политике заведено» ставится даже у пустого выбора", () => {
    const patch = policyPassportPatch(policyFromChoice([], {}));
    expect(patch.policyId).toBeNull();
    expect(patch.policyPreset).toBeNull();
    expect(Object.keys(patch).sort()).toEqual(["policyId", "policyPreset", "policyVersion"]);
  });
});

describe("предел кэшбэка", () => {
  const limits = cashbackLimits({ cashbackMin: 1, cashbackMax: 10 });

  it("внутри вилки проходит, вне — нет", () => {
    expect(cashbackWithinLimits(5, null, limits).ok).toBe(true);
    expect(cashbackWithinLimits(30, null, limits)).toMatchObject({ reason: "cashback_out_of_range" });
    expect(cashbackWithinLimits(0.5, null, limits)).toMatchObject({ reason: "cashback_out_of_range" });
  });

  it("прежнее число остаётся, пока его не меняют", () => {
    // Требование ТЗ «действующие договоры сохраняются»: сузил владелец вилку — продавец
    // обязан остаться способным поправить цену своего живого предложения.
    expect(cashbackWithinLimits(30, 30, limits).ok).toBe(true);
    expect(cashbackWithinLimits(null, 30, limits).ok).toBe(true);
    expect(cashbackWithinLimits(29, 30, limits)).toMatchObject({ reason: "cashback_out_of_range" });
  });

  it("запрет сильнее вилки, а молчание политики ничего не запрещает", () => {
    expect(cashbackWithinLimits(5, null, cashbackLimits({ cashbackAllowed: false }))).toMatchObject({
      reason: "cashback_forbidden",
    });
    expect(cashbackWithinLimits(49, null, cashbackLimits({})).ok).toBe(true);
    expect(cashbackWithinLimits(49, null, cashbackLimits(null)).ok).toBe(true);
  });
});

describe("умолчания предложения", () => {
  it("пустая политика даёт то же, что было до слайса", () => {
    const d = emptyOfferInitial({ kind: "GOODS" });
    expect(d).toMatchObject({ price: "", currency: "EUR", priceMode: "FIXED", cashbackPercent: "", exists: false });
  });

  it("политика заполняет названное и не трогает остальное", () => {
    const d = emptyOfferInitial({
      kind: "GOODS",
      policy: { currency: "USD", priceMode: "NEGOTIABLE", cashbackPercent: 3, returnDays: 30, negotiateReplyHours: 24 },
    });
    expect(d.currency).toBe("USD");
    expect(d.priceMode).toBe("NEGOTIABLE");
    expect(d.cashbackPercent).toBe("3");
    expect(d.returnDays).toBe("30");
    expect(d.negotiateReplyHours).toBe("24");
    expect(d.price).toBe("");
    expect(d.warrantyMonths).toBe("");
  });

  it("единица — из типа позиции, а не из политики", () => {
    expect(emptyOfferInitial({ kind: "CLASS" }).unit).not.toBe(emptyOfferInitial({ kind: "GOODS" }).unit);
  });
});

describe("шаг политики в мастере", () => {
  it("идёт до наполнения паспорта, и в режиме «продаю это» его нет", () => {
    // Слайс FX: шаг появляется, только когда шаблонов два и больше — выбор из одного
    // переключать нечем (правило DY), и цепочку тогда считает сервер.
    const base = {
      kind: "GOODS", canPrice: true, canStock: true, canClasses: false,
      own: "mine" as const, policyChoices: 2,
    };
    const create = wizardSteps({ mode: "create", ...base });
    expect(create[0]).toBe("own");
    expect(create.indexOf("policy")).toBeLessThan(create.indexOf("photos"));
    expect(wizardSteps({ mode: "sell", ...base })).not.toContain("policy");
    expect(wizardSteps({ mode: "create", ...base, policyChoices: 1 })).not.toContain("policy");
  });
});

describe("слова", () => {
  const pol = (en as Record<string, any>).cabinetPolicies;

  it("у каждого готового шаблона есть имя и подсказка", () => {
    for (const key of POLICY_PRESETS) {
      expect(pol.preset[key]?.name, key).toBeTruthy();
      expect(pol.preset[key]?.hint, key).toBeTruthy();
      // Готовый шаблон, который ничего не заполняет, — обещание, а не шаблон.
      expect(Object.keys(PRESET_SETTINGS[key]).length, key).toBeGreaterThan(0);
    }
  });

  it("ни один готовый шаблон не ставит предел", () => {
    // Предел — правило конкретной организации своим сотрудникам, и объявить его за неё
    // платформа не вправе.
    for (const key of POLICY_PRESETS) {
      const s = PRESET_SETTINGS[key] as Record<string, unknown>;
      expect("cashbackMin" in s || "cashbackMax" in s || "cashbackAllowed" in s, key).toBe(false);
    }
  });

  it("у каждого отказа разбора есть слова", () => {
    const reasons = [
      "name_required",
      "settings_empty",
      "seller_access_invalid",
      "export_class_invalid",
      "export_age_invalid",
      "country_overlap",
      "language_invalid",
      "price_mode_invalid",
      "currency_invalid",
      "reply_hours_invalid",
      "cashback_invalid",
      "cashback_range_invalid",
      "warranty_invalid",
      "return_invalid",
      "cancel_cutoff_invalid",
      "category_invalid",
      "category_taken",
      "name_taken",
      "too_many",
      "not_found",
      "no_change",
      "forbidden",
      "unauth",
    ];
    for (const r of reasons) expect(pol.error[r], r).toBeTruthy();
  });

  it("у каждого шага мастера есть подпись, включая новый", () => {
    const labels = (en as Record<string, any>).cabinetProducts.wizard.step as Record<string, string>;
    for (const step of WIZARD_STEPS) expect(labels[step], step).toBeTruthy();
  });

  it("у отказов предела в форме предложения есть слова", () => {
    const oe = (en as Record<string, any>).offers.error as Record<string, string>;
    expect(oe.cashback_forbidden).toBeTruthy();
    expect(oe.cashback_out_of_range).toBeTruthy();
  });
});
