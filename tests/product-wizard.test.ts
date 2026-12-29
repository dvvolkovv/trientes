import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import {
  WIZARD_PHASES,
  WIZARD_STEPS,
  needsPassport,
  nextStep,
  phaseOf,
  phaseProgress,
  prevStep,
  stepBlocker,
  stepPosition,
  stockStepApplies,
  wizardSteps,
} from "@/lib/products/wizard";
import { axisFor, kindsForBusiness } from "@/lib/products/kind-order";
import { PRODUCT_KINDS } from "@/lib/products/kinds";

const all = {
  mode: "create" as const,
  own: "mine" as const,
  kind: "GOODS",
  canPrice: true,
  canStock: true,
  canClasses: true,
};

describe("wizardSteps", () => {
  it("ведёт свою продукцию без поиска чужого", () => {
    // Первый вопрос — чьё это (слайс FX): производителю незачем искать чужой паспорт.
    expect(wizardSteps(all)).toEqual([
      "own",
      "kind",
      "category",
      "photos",
      "name",
      "desc",
      "attrs",
      "voice",
      "place",
      "offer",
      "check",
      "finish",
    ]);
  });

  it("у чужой продукции сперва ищет паспорт в облаке", () => {
    const steps = wizardSteps({ ...all, own: "resale" });
    expect(steps[0]).toBe("own");
    expect(steps[1]).toBe("find");
  });

  it("пока не ответили, чьё это, дальше первого шага не ведёт", () => {
    expect(wizardSteps({ ...all, own: null })).toEqual(["own"]);
  });

  it("нашли чужой паспорт — остаются место, цена и публикация", () => {
    // Свойства чужой вещи — дело её хозяина, наше дело цена (ТЗ 9.1).
    expect(wizardSteps({ ...all, mode: "sell", own: "resale" })).toEqual([
      "own",
      "find",
      "place",
      "offer",
      "check",
      "finish",
    ]);
  });

  it("спрашивает политику, только когда есть из чего выбирать", () => {
    // Выбор из одного шаблона — обманка (правило DY): цепочку считает сервер.
    expect(wizardSteps({ ...all, policyChoices: 1 })).not.toContain("policy");
    expect(wizardSteps({ ...all, policyChoices: 0 })).not.toContain("policy");
    const many = wizardSteps({ ...all, policyChoices: 2 });
    expect(many).toContain("policy");
    // И стоит она до того, как шаблон начнёт заполнять поля.
    expect(many.indexOf("policy")).toBeLessThan(many.indexOf("photos"));
  });

  it("шага участников в мастере нет: он нужен единицам, а дверь к ним есть в паспорте", () => {
    expect(wizardSteps(all)).not.toContain("members");
  });

  it("убирает шаг, на который у человека нет права, вместо серой кнопки", () => {
    expect(wizardSteps({ ...all, canPrice: false })).not.toContain("offer");
    expect(wizardSteps({ ...all, canStock: false })).not.toContain("place");
  });

  it("места нет там, где наличие не меряется вовсе", () => {
    for (const kind of ["DIGITAL", "SERVICE", "BOOKING", "PASS"]) {
      expect(stockStepApplies({ ...all, kind })).toBe(false);
    }
    expect(stockStepApplies({ ...all, kind: "GOODS" })).toBe(true);
    expect(stockStepApplies({ ...all, kind: "CLASS" })).toBe(true);
    expect(stockStepApplies({ ...all, kind: "CLASS", canClasses: false })).toBe(false);
  });

  it("сначала где, потом почём", () => {
    const steps = wizardSteps(all);
    expect(steps.indexOf("place")).toBeLessThan(steps.indexOf("offer"));
  });

  it("показывает, что получилось, до того как просит подпись", () => {
    const steps = wizardSteps(all);
    expect(steps.indexOf("check")).toBeLessThan(steps.indexOf("finish"));
  });
});

describe("этапы", () => {
  it("у каждого шага есть свой этап", () => {
    for (const s of WIZARD_STEPS) expect(WIZARD_PHASES.includes(phaseOf(s)), s).toBe(true);
  });

  it("этапы идут по порядку и не возвращаются назад", () => {
    const steps = wizardSteps(all);
    const order = steps.map((s) => WIZARD_PHASES.indexOf(phaseOf(s)));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("считает долю пройденного внутри этапа, а не по всему мастеру", () => {
    const steps = wizardSteps(all);
    // На первом шаге этап «что это» только начат, а следующие — пусты.
    const at = phaseProgress(steps, "own");
    expect(at.what).toBe(0);
    expect(at.publish).toBe(0);
    // Дошли до публикации — предыдущие этапы пройдены целиком.
    const end = phaseProgress(steps, "finish");
    expect(end.what).toBe(100);
    expect(end.make).toBe(100);
    expect(end.sell).toBe(100);
  });
});

describe("stepBlocker", () => {
  const ready = { own: "mine" as const, kind: "GOODS", category: "food", rubricId: null, photoCount: 1, name: "Чай", passportId: "p1" };

  it("называет, чего не хватает, вместо молчаливой серой кнопки", () => {
    expect(stepBlocker("own", { ...ready, own: null })).toBe("own");
    expect(stepBlocker("kind", { ...ready, kind: "" })).toBe("kind");
    expect(stepBlocker("category", { ...ready, category: "" })).toBe("category");
    expect(stepBlocker("photos", { ...ready, photoCount: 0 })).toBe("photos");
    expect(stepBlocker("name", { ...ready, name: "   " })).toBe("name");
    expect(stepBlocker("name", ready)).toBeNull();
  });

  it("у занятия группу не спрашивает — её задаёт направление", () => {
    const cls = { ...ready, kind: "CLASS", category: "", rubricId: null };
    expect(stepBlocker("category", cls)).toBe("direction");
    expect(stepBlocker("category", { ...cls, rubricId: "r1" })).toBeNull();
    // У товара с слайса JR своё дерево: держит либо его направление, либо общая группа.
    expect(stepBlocker("category", { ...ready, category: "", rubricId: "r1" })).toBeNull();
    expect(stepBlocker("category", { ...ready, category: "", rubricId: null })).toBe("category");
  });

  it("шаги после имени пишут в паспорт, а паспорта ещё нет", () => {
    expect(stepBlocker("desc", { ...ready, passportId: null })).toBe("passport");
    expect(stepBlocker("desc", ready)).toBeNull();
    expect(needsPassport("photos")).toBe(false);
    expect(needsPassport("name")).toBe(false);
    expect(needsPassport("voice")).toBe(true);
    expect(needsPassport("finish")).toBe(true);
  });
});

describe("ось вопроса «что это»", () => {
  it("у занятия и абонемента — направление, у прочего — группа каталога", () => {
    expect(axisFor("CLASS")).toBe("direction");
    expect(axisFor("PASS")).toBe("direction");
    for (const kind of ["GOODS", "DIGITAL"]) expect(axisFor(kind)).toBe("tree");
    for (const kind of ["SERVICE", "BOOKING"]) expect(axisFor(kind)).toBe("category");
  });

  it("незнакомый тип спрашивает группу: пустого экрана не бывает", () => {
    expect(axisFor("NOPE")).toBe("category");
  });
});

describe("что предлагаем по роду занятий", () => {
  it("лавке первыми — товар и услуга, студии — занятие и абонемент", () => {
    expect(kindsForBusiness("grocery", null).first.slice(0, 2)).toEqual(["GOODS", "SERVICE"]);
    expect(kindsForBusiness("wellness", null).first.slice(0, 2)).toEqual(["CLASS", "PASS"]);
  });

  it("отрасль решает, когда вида заведения нет", () => {
    expect(kindsForBusiness(null, "education").first[0]).toBe("CLASS");
  });

  it("незнакомый род занятий получает общий порядок, а не пустой экран", () => {
    const r = kindsForBusiness("nope", "nope");
    expect(r.first.length).toBeGreaterThan(0);
    expect([...r.first, ...r.rest].sort()).toEqual([...PRODUCT_KINDS].sort());
  });

  it("ни один тип не теряется и не показывается дважды", () => {
    for (const cat of ["grocery", "wellness", "cafe", "atm", null]) {
      const r = kindsForBusiness(cat, null);
      expect([...r.first, ...r.rest].sort()).toEqual([...PRODUCT_KINDS].sort());
    }
  });
});

describe("step position", () => {
  it("считает по шагам этого продавца, а не по всему реестру", () => {
    const steps = wizardSteps({ ...all, mode: "sell", own: "resale" });
    expect(stepPosition(steps, "place")).toEqual({ no: 3, total: 6 });
    expect(nextStep(steps, "place")).toBe("offer");
    expect(prevStep(steps, "place")).toBe("find");
    expect(nextStep(steps, "finish")).toBeNull();
    expect(prevStep(steps, "own")).toBeNull();
  });
});

describe("words", () => {
  it("у каждого шага, этапа и отказа есть свои слова", () => {
    const w = en.cabinetProducts.wizard as unknown as Record<string, Record<string, string>>;
    for (const step of WIZARD_STEPS) expect(w.step[step], step).toBeTruthy();
    for (const ph of WIZARD_PHASES) expect(w.phase[ph], ph).toBeTruthy();
    for (const code of ["own", "kind", "category", "direction", "photos", "name", "passport"]) {
      expect(w.blocked[code], code).toBeTruthy();
    }
  });

  it("слов для исчезнувших шагов не держит", () => {
    const w = en.cabinetProducts.wizard as unknown as Record<string, Record<string, string>>;
    expect(Object.keys(w.step).filter((k) => !(WIZARD_STEPS as readonly string[]).includes(k))).toEqual([]);
  });
});

describe("шаг видов в мастере (слайс DY)", () => {
  const base = { ...all, kind: "CLASS" };

  it("направление с двумя видами даёт шаг видов вместо шагов цены и места", () => {
    const steps = wizardSteps({ ...base, formatsAllowed: ["onsite", "online"] });
    expect(steps).toContain("formats");
    expect(steps).not.toContain("offer");
    expect(steps).not.toContain("place");
  });

  it("направление с одним видом шага не получает: переключать нечего", () => {
    const steps = wizardSteps({ ...base, formatsAllowed: ["onsite"] });
    expect(steps).not.toContain("formats");
    expect(steps).toContain("offer");
  });

  it("в режиме «продаю это» видов не заводят: паспорт чужой", () => {
    expect(wizardSteps({ ...base, mode: "sell", formatsAllowed: ["onsite", "online", "course"] })).not.toContain("formats");
  });
});
