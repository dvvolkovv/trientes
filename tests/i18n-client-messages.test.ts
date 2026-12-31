import { describe, it, expect } from "vitest";
import {
  baseRoots,
  clientRoots,
  matchRoute,
  pickNamespaces,
  namespacesForPathname,
  routeOfPathname,
} from "@/lib/i18n/client-messages";
import {
  BASE_NAMESPACES,
  ROUTE_NAMESPACES,
} from "@/lib/i18n/route-namespaces.generated";

const ROUTES = {
  "": ["common", "listing"],
  watchlist: ["common", "watchlist"],
  "coin/[slug]": ["common", "coinCard"],
  "cabinet/companies/[id]/products/[productId]": ["common", "cabinetProducts"],
  "cabinet/companies/new": ["common", "business"],
  "cabinet/companies/[id]": ["common", "business"],
} as const;

describe("routeOfPathname", () => {
  it("снимает локаль и отдаёт отрезки маршрута", () => {
    expect(routeOfPathname("/ru/coin/taler")).toEqual(["coin", "taler"]);
    expect(routeOfPathname("/en")).toEqual([]);
    expect(routeOfPathname("/ar/")).toEqual([]);
  });

  it("путь без локали маршрутом не считается", () => {
    expect(routeOfPathname("/01/4006381333931")).toBeNull();
    expect(routeOfPathname("/api/health")).toBeNull();
    expect(routeOfPathname("")).toBeNull();
  });

  it("отбрасывает строку запроса", () => {
    expect(routeOfPathname("/ru/products?kind=GOODS")).toEqual(["products"]);
  });
});

describe("matchRoute", () => {
  it("находит точный маршрут", () => {
    expect(matchRoute([], ROUTES)).toBe("");
    expect(matchRoute(["watchlist"], ROUTES)).toBe("watchlist");
  });

  it("подставляет динамический отрезок", () => {
    expect(matchRoute(["coin", "taler"], ROUTES)).toBe("coin/[slug]");
    expect(
      matchRoute(["cabinet", "companies", "abc", "products", "xyz"], ROUTES),
    ).toBe("cabinet/companies/[id]/products/[productId]");
  });

  it("точное совпадение сильнее динамического", () => {
    expect(matchRoute(["cabinet", "companies", "new"], ROUTES)).toBe(
      "cabinet/companies/new",
    );
    expect(matchRoute(["cabinet", "companies", "abc"], ROUTES)).toBe(
      "cabinet/companies/[id]",
    );
  });

  it("незнакомый путь остаётся неузнанным", () => {
    expect(matchRoute(["nope"], ROUTES)).toBeNull();
    expect(matchRoute(["coin", "taler", "extra"], ROUTES)).toBeNull();
  });
});

describe("pickNamespaces", () => {
  const messages = {
    common: { ok: "Ок", a11y: { close: "Закрыть" } },
    listing: { title: "Список" },
    cabinetProducts: { heavy: "x".repeat(50) },
  };

  it("отдаёт только названные области", () => {
    expect(pickNamespaces(messages, ["common", "listing"])).toEqual({
      common: messages.common,
      listing: messages.listing,
    });
  });

  it("незнакомую область молча пропускает", () => {
    expect(pickNamespaces(messages, ["nope"])).toEqual({});
  });

  it("подобласть отдаётся своей веткой, а не корнем целиком", () => {
    expect(pickNamespaces(messages, ["common.a11y"])).toEqual({
      common: { a11y: messages.common.a11y },
    });
  });

  it("корень, названный хоть раз, уезжает целиком — и ветки рядом его не урезают", () => {
    expect(pickNamespaces(messages, ["common.a11y", "common"])).toEqual({ common: messages.common });
    expect(pickNamespaces(messages, ["common", "common.a11y"])).toEqual({ common: messages.common });
  });

  it("две ветки одного корня складываются, незнакомая ветка пропускается", () => {
    const deep = { products: { sale: { a: "1" }, stock: { unit: { pcs: "шт." } }, heavy: { x: "y" } } };
    expect(pickNamespaces(deep, ["products.sale", "products.stock.unit", "products.nope"])).toEqual({
      products: { sale: { a: "1" }, stock: { unit: { pcs: "шт." } } },
    });
  });

  it("ветка внутри уже взятой ветки общий словарь не трогает", () => {
    const deep = { products: { stock: { unit: { pcs: "шт." }, low: "мало" } } };
    const before = JSON.stringify(deep);
    const got = pickNamespaces(deep, ["products.stock", "products.stock.unit"]);
    expect(got).toEqual({ products: { stock: deep.products.stock } });
    expect(JSON.stringify(deep)).toBe(before);
  });

  it("пустой список областей отдаёт пустой словарь, а не весь", () => {
    expect(pickNamespaces(messages, [])).toEqual({});
  });
});

describe("namespacesForPathname", () => {
  it("главная получает свой маленький набор", () => {
    const ns = namespacesForPathname("/ru");
    expect(ns).not.toBeNull();
    expect(ns).toContain("common");
    expect(ns).toContain("listing");
    expect(ns).not.toContain("cabinetProducts");
    expect(ns).not.toContain("admin");
  });

  it("страница монеты получает свой набор, а не набор главной", () => {
    const ns = namespacesForPathname("/en/coin/taler")!;
    // Набор несёт подобласти, а словарь режется по их веткам — так в `pickNamespaces`.
    expect(ns.map((n) => n.split(".")[0])).toContain("coinCard");
    expect(ns).toContain("common");
    expect(ns.map((n) => n.split(".")[0])).not.toContain("cabinetProducts");
  });

  it("путь без локали и незнакомый адрес отдают весь словарь", () => {
    expect(namespacesForPathname("/01/4006381333931")).toBeNull();
    expect(namespacesForPathname("/ru/nope/nope/nope")).toBeNull();
    expect(namespacesForPathname(null)).toBeNull();
  });

  it("каждый набор несёт базовые области", () => {
    for (const route of Object.keys(ROUTE_NAMESPACES)) {
      const path = `/ru${route ? "/" + route.replace(/\[[^\]]+\]/g, "x") : ""}`;
      const ns = namespacesForPathname(path);
      expect(ns, path).not.toBeNull();
      for (const b of BASE_NAMESPACES) expect(ns, path).toContain(b);
    }
  });
});

describe("граница: карта маршрутов выведена из кода", () => {
  it("сгенерированный файл в согласии с исходниками", async () => {
    const { buildRouteMap, renderRouteMap } = await import("../scripts/i18n/scan");
    const fs = await import("node:fs");
    const fresh = renderRouteMap(buildRouteMap());
    const onDisk = fs.readFileSync("src/lib/i18n/route-namespaces.generated.ts", "utf8");
    expect(
      fresh,
      "карта отстала от кода — выполните `npx tsx scripts/i18n/scan.ts --write`",
    ).toBe(onDisk);
  });

  it("нелитеральные вызовы useTranslations разобраны в реестре", async () => {
    const { buildRouteMap } = await import("../scripts/i18n/scan");
    expect(buildRouteMap().dynamicFiles).toEqual([]);
  });

  it("набор каждой страницы покрывает её клиентские области", async () => {
    const { buildRouteMap } = await import("../scripts/i18n/scan");
    const map = buildRouteMap();
    for (const [route, own] of Object.entries(map.routes)) {
      const served = new Set([...BASE_NAMESPACES, ...(ROUTE_NAMESPACES[route] ?? [])]);
      for (const ns of own) expect([...served], route).toContain(ns);
    }
  });
});

describe("clientRoots", () => {
  it("базовые корни входят в клиентские", () => {
    const client = new Set(clientRoots());
    for (const root of baseRoots()) expect(client.has(root)).toBe(true);
  });

  it("серверных областей в клиентском словаре нет", () => {
    // `notify` — тексты писем и сообщений в Telegram: их собирает сервер, и
    // возить их в браузер незачем.
    expect(clientRoots()).not.toContain("notify");
  });
});
