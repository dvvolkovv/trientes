import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  BUSINESS_ACTIVITIES,
  COMPANY_MODULES,
  MODULE_KEYS,
  enabledModules,
  moduleBlocker,
  parseActivities,
  parseModuleOverrides,
  type ModuleKey,
} from "@/lib/modules/registry";
import { COMPANY_TILES, tileVisible, tileBlocker, visibleTiles } from "@/lib/cabinet/company-nav";
import type { TeamPermissions } from "@/lib/company-team/permissions";

const ALL_RIGHTS: TeamPermissions = Object.fromEntries(
  ["card", "points", "products", "warehouses", "pricing", "tasks", "promos", "supply", "customers", "hiring", "sales", "reports", "automation", "classes"].map(
    (s) => [s, "EDIT"],
  ),
) as TeamPermissions;

function gateFor(modules: ModuleKey[], facts: { kybApproved?: boolean } = {}) {
  return { permissions: ALL_RIGHTS, isOwner: true, isExpert: true, modules, moduleFacts: facts };
}

describe("реестр модулей", () => {
  it("у каждой плитки есть модуль из реестра", () => {
    for (const tile of COMPANY_TILES) {
      expect(MODULE_KEYS, `плитка ${tile.key}`).toContain(tile.module);
    }
  });

  it("у каждого модуля есть хотя бы одна плитка — модуль без двери это обещание, а не доступ", () => {
    for (const key of MODULE_KEYS) {
      const tiles = COMPANY_TILES.filter((t) => t.module === key);
      expect(tiles.length, `модуль ${key} без плиток`).toBeGreaterThan(0);
    }
  });

  it("вид деятельности включает только существующие модули", () => {
    for (const def of COMPANY_MODULES) {
      for (const a of def.activities ?? []) {
        expect(BUSINESS_ACTIVITIES).toContain(a);
      }
    }
  });

  it("зависимости ссылаются на существующие модули", () => {
    for (const def of COMPANY_MODULES) {
      for (const req of def.requires ?? []) {
        if (req.kind === "module") for (const m of req.any) expect(MODULE_KEYS).toContain(m);
      }
    }
  });
});

describe("набор модулей", () => {
  it("пустые виды деятельности показывают всё — иначе выкладка отняла бы кабинет у живых", () => {
    expect(enabledModules([])).toEqual([...MODULE_KEYS]);
  });

  it("йога-студия получает занятия и ядро, но не торговлю и не производство", () => {
    const on = enabledModules(["classes"]);
    expect(on).toContain("classes");
    expect(on).toContain("core");
    expect(on).not.toContain("goods");
    expect(on).not.toContain("manufacturing");
  });

  it("сквозные модули остаются включёнными и при названных видах — иначе выбор видов отнял бы кассу", () => {
    const on = enabledModules(["classes"]);
    for (const key of ["payments", "till", "cryptoAccounting", "accounting"] as const) {
      expect(on, `сквозной ${key} пропал`).toContain(key);
    }
    expect(enabledModules(["classes"], { till: false })).not.toContain("till");
  });

  it("общепит и производство торгуют, производство получает паспорта", () => {
    expect(enabledModules(["food"])).toContain("goods");
    expect(enabledModules(["manufacturing"])).toContain("goods");
    expect(enabledModules(["manufacturing"])).toContain("manufacturing");
    expect(enabledModules(["food"])).not.toContain("manufacturing");
  });

  it("переопределение владельца сильнее видов деятельности, ядро не выключается", () => {
    expect(enabledModules(["classes"], { goods: true })).toContain("goods");
    expect(enabledModules(["goods"], { goods: false })).not.toContain("goods");
    expect(parseModuleOverrides({ core: false })).toEqual({});
    expect(enabledModules(["goods"], parseModuleOverrides({ core: false }))).toContain("core");
  });

  it("разбор отбрасывает незнакомое и держит порядок реестра", () => {
    expect(parseActivities(["classes", "nope", "goods"])).toEqual(["goods", "classes"]);
    expect(parseActivities("goods")).toEqual([]);
    expect(parseModuleOverrides({ payments: "yes", till: true })).toEqual({ till: true });
  });
});

describe("критерии приёмки ТЗ", () => {
  it("1: йога-студия не видит ни одной плитки склада, поставок и паспортов производителя", () => {
    const gate = gateFor(enabledModules(["classes"]));
    const keys = (["showcase", "household", "order"] as const).flatMap((g) => visibleTiles(g, gate).map((t) => t.key));
    for (const forbidden of ["warehouses", "supply", "policies", "attestations"]) {
      expect(keys, `йога видит ${forbidden}`).not.toContain(forbidden);
    }
    expect(keys).toContain("classes");
    expect(keys).toContain("passes");
    // Список позиций студии нужен: её занятия — такие же паспорта (решение реестра GS).
    expect(keys).toContain("products");
  });

  it("2: магазин видит склад и поставки, но не расписание занятий", () => {
    const gate = gateFor(enabledModules(["goods"]));
    const keys = (["showcase", "household", "order"] as const).flatMap((g) => visibleTiles(g, gate).map((t) => t.key));
    expect(keys).toContain("warehouses");
    expect(keys).toContain("supply");
    expect(keys).not.toContain("classes");
    expect(keys).not.toContain("passes");
  });

  it("ядро видно при любом наборе", () => {
    const gate = gateFor(enabledModules(["classes"]));
    const keys = (["showcase", "household", "order"] as const).flatMap((g) => visibleTiles(g, gate).map((t) => t.key));
    for (const core of ["points", "team", "tasks", "chat", "journal", "promos"]) {
      expect(keys).toContain(core);
    }
  });
});

describe("зависимости гасят плитку, а не прячут", () => {
  const payments = COMPANY_TILES.find((t) => t.key === "payments")!;

  it("приём оплаты виден без KYB, но с причиной", () => {
    const gate = gateFor(enabledModules([], {}), { kybApproved: false });
    expect(tileVisible(payments, gate)).toBe(true);
    expect(tileBlocker(payments, gate)).toBe("kyb");
  });

  it("с одобренным KYB причины нет", () => {
    const gate = gateFor(enabledModules([], {}), { kybApproved: true });
    expect(tileBlocker(payments, gate)).toBeNull();
  });

  it("криптоучёт требует приёма оплаты", () => {
    expect(moduleBlocker("cryptoAccounting", ["core", "cryptoAccounting"], {})).toBe("module:payments");
    expect(moduleBlocker("cryptoAccounting", ["core", "payments", "cryptoAccounting"], {})).toBeNull();
  });

  it("касса не требует ничего: чек со слов кассира пишется и за услугу", () => {
    expect(moduleBlocker("till", ["core", "till"], {})).toBeNull();
  });

  it("без модулей в калитке правило не применяется вовсе", () => {
    const gate = { permissions: ALL_RIGHTS, isOwner: true, isExpert: true };
    expect(tileVisible(payments, gate)).toBe(true);
    expect(tileBlocker(payments, gate)).toBeNull();
  });
});

describe("слова", () => {
  const dir = path.join(process.cwd(), "messages");
  const locales = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));

  it("у каждого модуля и вида деятельности есть подпись во всех языках", () => {
    for (const file of locales) {
      const msg = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
      const business = (msg as unknown as Record<string, unknown>).business as
        | { modules?: { module?: Record<string, string>; activity?: Record<string, string> } }
        | undefined;
      const mod = business?.modules;
      if (!mod) continue; // язык ещё не догнали прогоном переводов — ловит тест паритета
      for (const key of MODULE_KEYS) {
        expect(mod.module?.[key], `${file}: нет подписи модуля ${key}`).toBeTruthy();
      }
      for (const key of BUSINESS_ACTIVITIES) {
        expect(mod.activity?.[key], `${file}: нет подписи вида ${key}`).toBeTruthy();
      }
    }
  });
});
