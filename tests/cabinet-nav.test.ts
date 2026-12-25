import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import en from "../messages/en.json";
import {
  CABINET_TILES,
  CABINET_COLOR_KEYS,
  CABINET_GROUPS,
  CABINET_HASH_ALIASES,
  cabinetColorKey,
  cabinetContextKey,
  cabinetContexts,
  cabinetGroupKey,
  cabinetGroups,
  parseCabinetContext,
  visibleCabinetTiles,
} from "../src/lib/cabinet/personal-nav";
import { ADMIN_SECTIONS } from "../src/lib/admin-sections";
import { isSectionKey, readSectionColors } from "../src/lib/section-colors";

function lookup(path: string): unknown {
  return path.split(".").reduce<unknown>((node, key) => {
    if (!node || typeof node !== "object") return undefined;
    return (node as Record<string, unknown>)[key];
  }, en as unknown);
}

const pageFor = (path: string) =>
  resolve(__dirname, "..", "src/app/[locale]/cabinet", path, "page.tsx");

describe("карта личного кабинета", () => {
  it("у каждой плитки есть подпись в переводах", () => {
    for (const tile of CABINET_TILES) {
      expect(typeof lookup(tile.labelKey), `${tile.key} → ${tile.labelKey}`).toBe("string");
      if (tile.hintKey) {
        expect(typeof lookup(tile.hintKey), `${tile.key} → ${tile.hintKey}`).toBe("string");
      }
    }
  });

  // Плитка без страницы — это дверь в стену: человек нажимает и получает 404.
  it("у каждой плитки есть своя страница", () => {
    for (const tile of CABINET_TILES) {
      if (tile.external) continue;
      expect(existsSync(pageFor(tile.path)), `${tile.key} → ${tile.path}`).toBe(true);
    }
  });

  it("правка профиля из шапки ведёт на существующую страницу", () => {
    expect(existsSync(pageFor("profile"))).toBe(true);
  });

  it("ключей и путей по два не бывает", () => {
    expect(new Set(CABINET_TILES.map((t) => t.key)).size).toBe(CABINET_TILES.length);
    expect(new Set(CABINET_TILES.map((t) => t.path)).size).toBe(CABINET_TILES.length);
  });

  it("служебные плитки видит только сотрудник", () => {
    const guest = visibleCabinetTiles(false).map((t) => t.key);
    expect(guest).not.toContain("admin");
    expect(visibleCabinetTiles(true).map((t) => t.key)).toContain("admin");
  });

  // Слайс BT: язык, валюта, тема, пароль, фактор и сеансы — это всё «я», и
  // живут они в профиле. Своя плитка вернула бы вторую дверь к одному предмету.
  it("у настроек и второго фактора своих плиток нет", () => {
    const keys = CABINET_TILES.map((t) => t.key);
    expect(keys).not.toContain("settings");
    expect(keys).not.toContain("mfa");
  });

  it("прежние якоря настроек и фактора ведут в профиль, к своему месту", () => {
    expect(CABINET_HASH_ALIASES.settings).toBe("profile#settings");
    expect(CABINET_HASH_ALIASES.mfa).toBe("profile#security");
  });

  it("старый якорь ведёт на существующую плитку или на профиль", () => {
    for (const [hash, target] of Object.entries(CABINET_HASH_ALIASES)) {
      const path = target.split("#")[0];
      const known = path === "profile" || CABINET_TILES.some((t) => t.path === path);
      expect(known, `#${hash} → ${target}`).toBe(true);
    }
  });
});

describe("контексты и группы кабинета", () => {
  // Плитка без места — плитка, которой нет ни на одном экране: она была бы
  // написана, переведена и невидима.
  it("у каждой плитки названо место хотя бы в одном контексте", () => {
    for (const tile of CABINET_TILES) {
      const places = Object.values(tile.at).filter(Boolean);
      expect(places.length, tile.key).toBeGreaterThan(0);
      for (const g of places) expect(CABINET_GROUPS).toContain(g);
    }
  });

  it("у каждой группы и каждого контекста есть подпись", () => {
    for (const g of CABINET_GROUPS) {
      expect(typeof lookup(cabinetGroupKey(g)), g).toBe("string");
    }
    for (const c of ["client", "pro"] as const) {
      expect(typeof lookup(cabinetContextKey(c)), c).toBe("string");
    }
  });

  it("пустых групп не возвращается", () => {
    for (const ctx of ["client", "pro"] as const) {
      for (const hasPro of [false, true]) {
        for (const isStaff of [false, true]) {
          for (const g of cabinetGroups(ctx, { isStaff, hasPro })) {
            expect(g.tiles.length, `${ctx}/${g.group}`).toBeGreaterThan(0);
          }
        }
      }
    }
  });

  // ТЗ: пока роль не активирована, в меню стоит «Стать специалистом»; после
  // активации на его месте появляется переключатель контекста.
  it("«Стать специалистом» стоит у клиента, пока профиля нет", () => {
    const off = cabinetGroups("client", { isStaff: false, hasPro: false })
      .flatMap((g) => g.tiles.map((t) => t.key));
    const on = cabinetGroups("client", { isStaff: false, hasPro: true })
      .flatMap((g) => g.tiles.map((t) => t.key));
    expect(off).toContain("specialist");
    expect(on).not.toContain("specialist");
  });

  it("контекст специалиста появляется только вместе с профилем", () => {
    expect(cabinetContexts(false)).toEqual(["client"]);
    expect(cabinetContexts(true)).toEqual(["client", "pro"]);
  });

  // Чужое значение в адресе — это «клиент», а не пустой экран (правило DC).
  it("разбор адреса не ломается от чужого значения", () => {
    expect(parseCabinetContext("pro", true)).toBe("pro");
    expect(parseCabinetContext("pro", false)).toBe("client");
    expect(parseCabinetContext("nope", true)).toBe("client");
    expect(parseCabinetContext(undefined, true)).toBe("client");
    expect(parseCabinetContext(["pro"], true)).toBe("client");
  });

  it("служебная плитка не попадает к обычному человеку ни в одном контексте", () => {
    for (const ctx of ["client", "pro"] as const) {
      const keys = cabinetGroups(ctx, { isStaff: false, hasPro: true })
        .flatMap((g) => g.tiles.map((t) => t.key));
      expect(keys).not.toContain("admin");
    }
  });

  it("у специалиста в его контексте есть своя работа", () => {
    const keys = cabinetGroups("pro", { isStaff: false, hasPro: true })
      .flatMap((g) => g.tiles.map((t) => t.key));
    expect(keys).toContain("specialist");
    expect(keys).toContain("orders");
    expect(keys).toContain("dossier");
  });
});

describe("ключи цвета кабинета", () => {
  // Без приставки цвет своей компании красил бы администраторскую очередь
  // компаний: у админки есть и `companies`, и `coins`.
  it("не сталкиваются с разделами админки", () => {
    const admin = new Set<string>(ADMIN_SECTIONS.map((s) => s.key));
    for (const key of CABINET_COLOR_KEYS) {
      expect(key.startsWith("cab:"), key).toBe(true);
      expect(admin.has(key), key).toBe(false);
    }
  });

  it("известны проверке на запись", () => {
    expect(isSectionKey(cabinetColorKey("alerts"))).toBe(true);
    expect(isSectionKey("cab:nosuch")).toBe(false);
  });

  it("чужой ключ из базы читается как отсутствующий", () => {
    expect(readSectionColors({ "cab:alerts": "red", "cab:nosuch": "red", queues: "teal" })).toEqual(
      { "cab:alerts": "red", queues: "teal" },
    );
  });
});

describe("хаб клиента: основное и «Все разделы» (слайс IO)", () => {
  it("основных плиток около восьми, остальное не теряется", async () => {
    const { cabinetGroups, splitClientHub } = await import("@/lib/cabinet/personal-nav");
    const groups = cabinetGroups("client", { isStaff: false, hasPro: false, counts: {} });
    const all = groups.flatMap((g) => g.tiles.map((t) => t.key)).sort();
    const { primary, rest } = splitClientHub(groups, {});
    expect(primary.length).toBeGreaterThanOrEqual(6);
    expect(primary.length).toBeLessThanOrEqual(9);
    const after = [...primary.map((t) => t.key), ...rest.flatMap((g) => g.tiles.map((t) => t.key))].sort();
    expect(after).toEqual(all);
  });

  it("раздел с записями поднимается в основные сам", async () => {
    const { cabinetGroups, splitClientHub } = await import("@/lib/cabinet/personal-nav");
    const groups = cabinetGroups("client", { isStaff: false, hasPro: false, counts: {} });
    const before = splitClientHub(groups, {}).primary.map((t) => t.key);
    expect(before).not.toContain("receipts");
    const after = splitClientHub(groups, { receipts: 2, classes: 1 }).primary.map((t) => t.key);
    expect(after).toContain("receipts");
    expect(after).toContain("classes");
  });
});
