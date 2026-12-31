import { describe, expect, it } from "vitest";
import fs from "node:fs";
import {
  LAUNCH_STEPS,
  launchSteps,
  launchProgress,
  launchPending,
  type LaunchInput,
  type LaunchStepKey,
} from "@/lib/modules/launch";
import { enabledModules } from "@/lib/modules/registry";
import { companyMode, modeOverrides } from "@/lib/modules/mode";

/** Готовое предприятие: все обязательные шаги пройдены. */
function ready(over: Partial<LaunchInput> = {}): LaunchInput {
  return {
    modules: enabledModules(["goods"]),
    moduleFacts: { kybApproved: true },
    profile: { displayName: "Лавка", legalName: "Lavka GmbH", countryCode: "AT", city: "Wien" },
    kyb: "approved",
    activitiesNamed: true,
    card: { description: "Чай и кофе", logoUrl: "/uploads/x.png" },
    livePoints: 1,
    pricedItems: 2,
    stockQty: 10,
    futureSlots: 0,
    marketing: { promos: 1, ads: 0, cashback: false },
    payLinkLive: true,
    booksConnected: true,
    listing: { status: "APPROVED", suspended: false },
    ...over,
  };
}

function byKey(input: LaunchInput) {
  const map = new Map<LaunchStepKey, ReturnType<typeof launchSteps>[number]>();
  for (const s of launchSteps(input)) map.set(s.key, s);
  return map;
}

describe("мастер запуска: шаги по модулям", () => {
  it("у торговли семь шагов, у студии и у рекламного режима — меньше", () => {
    expect(launchSteps(ready()).map((s) => s.key)).toEqual([...LAUNCH_STEPS]);
    // Режим «только реклама» выключает приём оплаты — шага нет вовсе (ТЗ).
    const ads = launchSteps(ready({ modules: enabledModules(["goods"], modeOverrides("ads")) }));
    expect(ads.map((s) => s.key)).not.toContain("payments");
    // Он же выключает бухгалтерию — шага учёта нет тоже (слайс KG).
    expect(ads.map((s) => s.key)).not.toContain("books");
    expect(ads).toHaveLength(LAUNCH_STEPS.length - 2);
  });

  it("наличие спрашивается по модулю: остаток у торговли, занятие у занятий", () => {
    const shop = byKey(ready({ stockQty: 0 }));
    expect(shop.get("items")?.missing).toEqual(["stock"]);
    const studio = byKey(
      ready({ modules: enabledModules(["classes"]), stockQty: 0, futureSlots: 0 }),
    );
    expect(studio.get("items")?.missing).toEqual(["schedule"]);
    // Услуга по заказу: ни склада, ни расписания — наличия не существует, и мы его не просим.
    const master = byKey(ready({ modules: enabledModules(["services"]), stockQty: 0, futureSlots: 0 }));
    expect(master.get("items")?.state).toBe("done");
  });

  it("без единой позиции наличие не спрашивается вовсе", () => {
    expect(byKey(ready({ pricedItems: 0, stockQty: 0 })).get("items")?.missing).toEqual(["item"]);
  });
});

describe("мастер запуска: состояния", () => {
  it("проверка на модерации и заявка на модерации ждут платформу, а не владельца", () => {
    const steps = byKey(ready({ listing: { status: "PENDING", suspended: false } }));
    expect(steps.get("publish")?.state).toBe("waiting");
    expect(launchPending(launchSteps(ready({ listing: { status: "PENDING", suspended: false } })))).toBe(false);
  });

  it("отказ по заявке зовёт владельца, надзор — нет", () => {
    expect(byKey(ready({ listing: { status: "REJECTED", suspended: false } })).get("publish")?.state).toBe("todo");
    const suspended = byKey(ready({ listing: { status: "APPROVED", suspended: true } })).get("publish");
    expect(suspended?.state).toBe("blocked");
    expect(suspended?.blockedBy).toBe("suspended");
  });

  it("приём оплаты без одобренного KYB гаснет тем же кодом, что плитка", () => {
    const step = byKey(ready({ moduleFacts: {}, kyb: "none", payLinkLive: false })).get("payments");
    expect(step?.state).toBe("blocked");
    expect(step?.blockedBy).toBe("kyb");
  });

  it("пустые поля перечисляются, а не сводятся к «не сделано»", () => {
    const steps = byKey(
      ready({
        profile: { displayName: "", legalName: "L", countryCode: "", city: "Wien" },
        card: { description: "", logoUrl: "" },
        livePoints: 0,
      }),
    );
    expect(steps.get("profile")?.missing).toEqual(["displayName", "country"]);
    expect(steps.get("place")?.missing).toEqual(["description", "logo", "point"]);
  });
});

describe("мастер запуска: полоса", () => {
  it("маркетинг и учёт в счёт не идут", () => {
    const steps = launchSteps(ready({ marketing: { promos: 0, ads: 0, cashback: false }, booksConnected: false }));
    const { done, total } = launchProgress(steps);
    expect(total).toBe(LAUNCH_STEPS.length - 2);
    expect(steps.find((s) => s.key === "books")).toMatchObject({ state: "todo", optional: true });
    expect(done).toBe(total);
    expect(launchPending(steps)).toBe(false);
  });

  it("незакрытый обязательный шаг зовёт владельца", () => {
    expect(launchPending(launchSteps(ready({ activitiesNamed: false })))).toBe(true);
  });
});

describe("режим работы — производная, а не колонка", () => {
  it("ни одного денежного модуля — «только реклама»", () => {
    expect(companyMode(enabledModules(["goods"]))).toBe("sales");
    expect(companyMode(enabledModules(["goods"], modeOverrides("ads")))).toBe("ads");
    // Включена одна касса — это уже продажи: денег касается любой из четырёх.
    expect(companyMode(["core", "goods", "till"])).toBe("sales");
  });

  it("«продажи» снимают переопределения, а не ставят «вкл»", () => {
    const off = modeOverrides("ads");
    expect(modeOverrides("sales", off)).toEqual({});
    expect(companyMode(enabledModules(["goods"], modeOverrides("sales", off)))).toBe("sales");
    // Чужие переопределения режим не трогает: он про деньги, а не про виды деятельности.
    expect(modeOverrides("sales", { ...off, goods: false })).toEqual({ goods: false });
  });
});

describe("границы слайса", () => {
  it("у каждого шага есть слова на каждом языке", () => {
    const locales = fs.readdirSync("messages").filter((f) => f.endsWith(".json"));
    for (const file of locales) {
      const dict = JSON.parse(fs.readFileSync(`messages/${file}`, "utf8"));
      const launch = dict.business?.launch;
      if (!launch) continue; // перевод догоняется прогоном i18n
      for (const key of LAUNCH_STEPS) {
        expect(launch.step?.[key], `${file}: step.${key}`).toBeTruthy();
      }
    }
  });

  it("состояние шага не хранится ни одной колонкой", () => {
    const schema = fs.readFileSync("prisma/schema.prisma", "utf8");
    expect(schema).not.toMatch(/launchStep|launchDone|wizardStep/i);
  });
});
