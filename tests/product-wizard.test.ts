import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import {
  WIZARD_STEPS,
  needsPassport,
  nextStep,
  prevStep,
  stepBlocker,
  stepPosition,
  stockStepApplies,
  wizardSteps,
} from "@/lib/products/wizard";

const all = { mode: "create" as const, kind: "GOODS", canPrice: true, canStock: true, canClasses: true };

describe("wizardSteps", () => {
  it("walks the whole flow when the person may do everything", () => {
    // Шаг «Участники» (ТЗ 9, пункт 6) появился в слайсе ED: до него рабочего
    // пространства паспорта в проекте не было вовсе.
    expect(wizardSteps(all)).toEqual([
      "find",
      // Шаг «Политика» (ТЗ 19.3) появился в слайсе ES: шаблон заполняет умолчания
      // паспорта и предложения, и ТЗ ставит его первым шагом создания.
      "policy",
      "kind",
      "category",
      "basics",
      "details",
      "members",
      "offer",
      "stock",
      "finish",
    ]);
  });

  it("skips the passport steps when the person sells someone else's passport", () => {
    // «Продаю это»: свойства чужой вещи — дело её хозяина, наше дело цена (ТЗ 9.1).
    expect(wizardSteps({ ...all, mode: "sell" })).toEqual(["find", "offer", "stock", "finish"]);
  });

  it("drops a step the person has no right to instead of greying it out", () => {
    expect(wizardSteps({ ...all, canPrice: false })).not.toContain("offer");
    expect(wizardSteps({ ...all, canStock: false })).not.toContain("stock");
  });

  it("has no availability step where availability is not measured at all", () => {
    // У цифрового товара, услуги, брони и абонемента наличие не меряется ничем:
    // экран со словами «тут ничего не нужно» — шаг-обманка (правило BI).
    for (const kind of ["DIGITAL", "SERVICE", "BOOKING", "PASS"]) {
      expect(stockStepApplies({ ...all, kind })).toBe(false);
    }
    expect(stockStepApplies({ ...all, kind: "GOODS" })).toBe(true);
    // У занятия наличие считает расписание — и шага нет без права на тот раздел:
    // он вёл бы в 404.
    expect(stockStepApplies({ ...all, kind: "CLASS" })).toBe(true);
    expect(stockStepApplies({ ...all, kind: "CLASS", canClasses: false })).toBe(false);
  });
});

describe("stepBlocker", () => {
  it("names what is missing instead of going dark", () => {
    expect(stepBlocker("basics", { name: "  ", passportId: null })).toBe("name");
    expect(stepBlocker("basics", { name: "Чай", passportId: null })).toBeNull();
    // Шаги после «Основного» пишут в паспорт, а паспорта ещё нет.
    expect(stepBlocker("details", { name: "Чай", passportId: null })).toBe("passport");
    expect(stepBlocker("details", { name: "Чай", passportId: "p1" })).toBeNull();
  });

  it("knows which steps need the passport row", () => {
    expect(needsPassport("kind")).toBe(false);
    expect(needsPassport("offer")).toBe(true);
    expect(needsPassport("finish")).toBe(true);
  });
});

describe("step position", () => {
  it("counts by this person's own steps, not by the whole registry", () => {
    const steps = wizardSteps({ ...all, mode: "sell" });
    expect(stepPosition(steps, "offer")).toEqual({ no: 2, total: 4 });
    expect(nextStep(steps, "offer")).toBe("stock");
    expect(prevStep(steps, "offer")).toBe("find");
    expect(nextStep(steps, "finish")).toBeNull();
    expect(prevStep(steps, "find")).toBeNull();
  });
});

describe("words", () => {
  it("gives every step and every refusal its own words", () => {
    // Код без слов выходит на экран кодом (правило `merchant-labels`).
    const w = en.cabinetProducts.wizard as unknown as Record<string, Record<string, string>>;
    for (const step of WIZARD_STEPS) expect(w.step[step], step).toBeTruthy();
    for (const code of ["name", "passport"]) expect(w.blocked[code], code).toBeTruthy();
  });

  it("keeps no words for steps that no longer exist", () => {
    const w = en.cabinetProducts.wizard as unknown as Record<string, Record<string, string>>;
    expect(Object.keys(w.step).filter((k) => !(WIZARD_STEPS as readonly string[]).includes(k))).toEqual([]);
  });
});

describe("шаг видов в мастере (слайс DY)", () => {
  const base = { mode: "create" as const, kind: "CLASS", canPrice: true, canStock: true, canClasses: true };

  it("направление с двумя видами даёт шаг видов вместо шагов цены и наличия", () => {
    const steps = wizardSteps({ ...base, formatsAllowed: ["onsite", "online"] });
    expect(steps).toContain("formats");
    // Цена и расписание принадлежат виду, а не ядру: иначе у одного занятия две цены.
    expect(steps).not.toContain("offer");
    expect(steps).not.toContain("stock");
  });

  it("направление с одним видом шага не получает: переключать нечего", () => {
    const steps = wizardSteps({ ...base, formatsAllowed: ["onsite"] });
    expect(steps).not.toContain("formats");
    expect(steps).toContain("offer");
  });

  it("в режиме «продаю это» видов не заводят: паспорт чужой", () => {
    const steps = wizardSteps({ ...base, mode: "sell", formatsAllowed: ["onsite", "online", "course"] });
    expect(steps).not.toContain("formats");
  });

  it("шагу видов нужна уже заведённая строка паспорта", () => {
    expect(stepBlocker("formats", { name: "Йога", passportId: null })).toBe("passport");
    expect(stepBlocker("formats", { name: "Йога", passportId: "p1" })).toBeNull();
  });
});
