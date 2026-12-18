/**
 * Сканер областей перевода, нужных браузеру.
 *
 * Обходит граф импортов от входной точки, отмечает границу `"use client"` и
 * собирает литералы `useTranslations("…")`. Набор маршрута выводится из кода,
 * а не пишется руками: карта, писанная рукой, отстаёт молча, и отставание
 * видно не на сборке, а на экране посетителя строкой `MISSING_MESSAGE`.
 *
 * Запуск: `npx tsx scripts/i18n/scan.ts --write` (перепишет сгенерированный
 * файл) или без флага — напечатает карту.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const SRC = path.join(ROOT, "src");
const APP_LOCALE = path.join(SRC, "app", "[locale]");

/**
 * Области у вызовов, чьё имя не литерал.
 *
 * Их два на весь проект, и оба разобраны: `ZoneField` принимает имя области
 * свойством (`cabinetSpecialist.zone` у специалиста, `cabinetMini.zone` у
 * объявления частного лица), `OrderSteps` выбирает между двумя литералами
 * тернарником. Файл с нелитеральным вызовом обязан стоять здесь — иначе тест
 * границы называет его по имени.
 */
export const MANUAL_NAMESPACES: Record<string, readonly string[]> = {
  "src/components/specialist/zone-field.tsx": ["cabinetSpecialist.zone", "cabinetMini.zone"],
  "src/components/orders/order-steps.tsx": ["serviceOrder.survey", "serviceOrder.act"],
  // Плашка «свободен / занят» берёт ключ целым путём от корня: состояний четыре, и
  // область у них одна.
  "src/components/specialist/duty-pill.tsx": ["specialist.duty"],
};

const cache = new Map<string, string>();
/**
 * Содержимое файла **без комментариев**: пояснение к самому правилу называет
 * `useTranslations()` словами, и сканер ловил бы сам текст объяснения (та же ловушка,
 * что у границ опроса GA и списка монет GO).
 */
function read(file: string): string {
  let v = cache.get(file);
  if (v === undefined) {
    v = fs
      .readFileSync(file, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    cache.set(file, v);
  }
  return v;
}

function resolveImport(spec: string, fromFile: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = path.join(SRC, spec.slice(2));
  else if (spec.startsWith("./") || spec.startsWith("../")) base = path.resolve(path.dirname(fromFile), spec);
  else return null;
  for (const c of [base + ".tsx", base + ".ts", path.join(base, "index.tsx"), path.join(base, "index.ts"), base]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}

const isClientModule = (file: string) => /^\s*["']use client["']/m.test(read(file).slice(0, 400));

function importsOf(file: string): string[] {
  const out: string[] = [];
  for (const m of read(file).matchAll(/(?:from\s*|import\s*\(\s*)["']([^"']+)["']/g)) {
    const r = resolveImport(m[1], file);
    if (r) out.push(r);
  }
  return out;
}

function literalNamespaces(file: string): string[] {
  const out: string[] = [];
  for (const m of read(file).matchAll(/useTranslations\(\s*["'`]([^"'`]*)["'`]\s*\)/g)) out.push(m[1]);
  return out;
}

/**
 * Вызовы, чьё имя области не литерал, — их разбирает `MANUAL_NAMESPACES`.
 *
 * Корневой вызов `useTranslations()` считается таким же: он берёт ключ целым путём
 * (`t("support.topic.PAYMENT")`), и сканеру взять из него область неоткуда. Прежде он
 * пропускался молча — то есть строка такого компонента выходила бы на урезанном
 * словаре маршрута (слайс GP) как `MISSING_MESSAGE`, и видно это было бы только
 * глазом на живой странице.
 */
export function dynamicCallSites(file: string): number {
  let n = 0;
  for (const m of read(file).matchAll(/useTranslations\(([^)]*)\)/g)) {
    const arg = m[1].trim();
    if (/^["'`][^"'`]*["'`]$/.test(arg)) continue;
    n++;
  }
  return n;
}

export type ScanResult = { namespaces: string[]; dynamicFiles: string[] };

/** Области, которые спросит браузер при отрисовке этих входных точек. */
export function scanNamespaces(entries: readonly string[]): ScanResult {
  const seen = new Set<string>();
  const ns = new Set<string>();
  const dynamicFiles = new Set<string>();
  const stack: Array<[string, boolean]> = entries.map((e) => [e, false]);
  while (stack.length) {
    const [file, inClient] = stack.pop()!;
    const key = `${file}#${inClient ? "c" : "s"}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const client = inClient || isClientModule(file);
    if (client) {
      for (const n of literalNamespaces(file)) ns.add(n);
      const rel = path.relative(ROOT, file);
      const manual = MANUAL_NAMESPACES[rel];
      if (manual) for (const n of manual) ns.add(n);
      if (dynamicCallSites(file) > 0 && !manual) dynamicFiles.add(rel);
    }
    for (const dep of importsOf(file)) stack.push([dep, client]);
  }
  return { namespaces: [...ns].sort(), dynamicFiles: [...dynamicFiles].sort() };
}

function walk(dir: string, name: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, name, out);
    else if (e.name === name) out.push(p);
  }
  return out;
}

/** Отрезки маршрута для файла страницы: группы `(x)` в адрес не входят. */
export function routeOfPageFile(pageFile: string): string {
  const rel = path.relative(APP_LOCALE, path.dirname(pageFile));
  if (rel === "" || rel === ".") return "";
  return rel
    .split(path.sep)
    .filter((s) => !(s.startsWith("(") && s.endsWith(")")))
    .join("/");
}

/** Раскладки и `not-found` над страницей — они рисуются вместе с ней. */
function shellOf(pageFile: string): string[] {
  const out: string[] = [];
  let dir = path.dirname(pageFile);
  while (dir.startsWith(APP_LOCALE)) {
    for (const n of ["layout.tsx", "not-found.tsx", "template.tsx", "error.tsx"]) {
      const f = path.join(dir, n);
      if (fs.existsSync(f)) out.push(f);
    }
    if (dir === APP_LOCALE) break;
    dir = path.dirname(dir);
  }
  return out;
}

export type RouteMap = { base: string[]; routes: Record<string, string[]>; dynamicFiles: string[] };

export function buildRouteMap(): RouteMap {
  const baseScan = scanNamespaces([path.join(APP_LOCALE, "layout.tsx")]);
  const base = baseScan.namespaces;
  const dynamicFiles = new Set(baseScan.dynamicFiles);
  const routes: Record<string, string[]> = {};
  for (const pageFile of walk(APP_LOCALE, "page.tsx")) {
    const route = routeOfPageFile(pageFile);
    const scan = scanNamespaces([pageFile, ...shellOf(pageFile)]);
    for (const f of scan.dynamicFiles) dynamicFiles.add(f);
    const own = scan.namespaces.filter((n) => !base.includes(n));
    // Маршрут, у которого уже есть набор (две страницы одного адреса не бывает),
    // сливается — на всякий случай, чтобы карта не теряла области молча.
    routes[route] = [...new Set([...(routes[route] ?? []), ...own])].sort();
  }
  return { base, routes, dynamicFiles: [...dynamicFiles].sort() };
}

export function renderRouteMap(map: RouteMap): string {
  const lines: string[] = [];
  lines.push("// Сгенерировано `npx tsx scripts/i18n/scan.ts --write`. Руками не править:");
  lines.push("// набор выводится из графа импортов, и тест границы сверяет файл с исходниками.");
  lines.push("");
  lines.push("/** Области, нужные каждой странице: их спрашивают шапка, подвал и счётчик. */");
  lines.push(`export const BASE_NAMESPACES = ${JSON.stringify(map.base)} as const;`);
  lines.push("");
  lines.push("/** Области сверх базовых — по шаблону маршрута (адрес без локали). */");
  lines.push("export const ROUTE_NAMESPACES: Readonly<Record<string, readonly string[]>> = {");
  for (const route of Object.keys(map.routes).sort()) {
    lines.push(`  ${JSON.stringify(route)}: ${JSON.stringify(map.routes[route])},`);
  }
  lines.push("};");
  lines.push("");
  return lines.join("\n");
}

if (process.argv[1] && process.argv[1].endsWith("scan.ts")) {
  const map = buildRouteMap();
  if (map.dynamicFiles.length > 0) {
    console.error("Нелитеральные вызовы вне реестра:", map.dynamicFiles.join(", "));
    process.exit(1);
  }
  const target = path.join(SRC, "lib", "i18n", "route-namespaces.generated.ts");
  if (process.argv.includes("--write")) {
    fs.writeFileSync(target, renderRouteMap(map));
    console.log(`written ${path.relative(ROOT, target)}: ${Object.keys(map.routes).length} routes, base ${map.base.length}`);
  } else {
    console.log(renderRouteMap(map));
  }
}
