/**
 * Ось «что ищете» — одна вместо четырёх. Слайс FW.
 * Спека `docs/superpowers/specs/2026-12-12-catalog-steps-country-design.md`.
 *
 * До слайса каталог спрашивал одно и то же четырьмя фильтрами: тип позиции, категорию,
 * рубрику (а она **сама** задаёт категорию через `Rubric.categoryKey`) и вид занятия (а он
 * **сам** задаёт тип через `FORMAT_KIND`). Здесь они сведены в одну лестницу:
 *
 *   ветка (товары · услуги) → раздел → направление → стиль
 *
 * Решения, которые стоит помнить:
 *
 * - **Ветка выводится из типа позиции, а не спрашивается.** `GOODS`/`DIGITAL` — вещь,
 *   остальные четыре — работа. Незнакомый тип ветки не получает вовсе: молча приписать
 *   его к товарам значило бы соврать о позиции (правило BE/BI).
 * - **Раздел бывает двух родов, и оба настоящие.** У позиции с рубрикой раздел берётся из
 *   справочника (DX), без рубрики — из категории. Это не упрощение: на живом проде рубрика
 *   стоит у одного паспорта из девяти, и дерево «только рубрики» потеряло бы восемь живых
 *   услуг. Ключ поэтому несёт род (`r:sport`, `c:food`) — один параметр, однозначный разбор.
 * - **Подписи рубрик приходят из справочника, подписи категорий — из переводов.** Строка
 *   из базы без своего перевода вышла бы на экран пустой (развилка DX), поэтому
 *   категорийная плитка отдаёт `label: null`, и слово подставляет страница.
 * - **Пустых плиток не бывает.** В тупик зайти нельзя, и число стоит рядом с плиткой.
 */
import { isProductCategory } from "@/lib/products/categories";
import { isProductKind, type ProductKind } from "@/lib/products/kinds";
import { rubricName, type RubricNode } from "@/lib/rubrics/tree";
import type { Locale } from "@/lib/locales";

export const CATALOG_BRANCHES = ["goods", "services"] as const;
export type CatalogBranch = (typeof CATALOG_BRANCHES)[number];

const BRANCH_OF_KIND: Record<ProductKind, CatalogBranch> = {
  GOODS: "goods",
  DIGITAL: "goods",
  SERVICE: "services",
  CLASS: "services",
  BOOKING: "services",
  PASS: "services",
};

export function isCatalogBranch(v: unknown): v is CatalogBranch {
  return typeof v === "string" && (CATALOG_BRANCHES as readonly string[]).includes(v);
}

export function branchOfKind(kind: string): CatalogBranch | null {
  return isProductKind(kind) ? BRANCH_OF_KIND[kind] : null;
}

export function kindsOfBranch(branch: CatalogBranch): ProductKind[] {
  return (Object.keys(BRANCH_OF_KIND) as ProductKind[]).filter((k) => BRANCH_OF_KIND[k] === branch);
}

/** Строка свода: сколько позиций у пары «тип × категория × направление». */
export type CatalogCombo = { kind: string; category: string; rubricId: string | null; count: number };

export type SectionRef = { kind: "rubric" | "category"; key: string };

export function parseSectionKey(raw: string | null | undefined): SectionRef | null {
  const text = (raw ?? "").trim();
  if (text.startsWith("r:")) {
    const key = text.slice(2);
    return key ? { kind: "rubric", key } : null;
  }
  if (text.startsWith("c:")) {
    const key = text.slice(2);
    return isProductCategory(key) ? { kind: "category", key } : null;
  }
  return null;
}

function allNodes(tree: readonly RubricNode[], out: RubricNode[] = []): RubricNode[] {
  for (const n of tree) {
    out.push(n);
    if (n.children.length) allNodes(n.children, out);
  }
  return out;
}

/**
 * Раздел позиции: рубрика сильнее категории, но её может не быть вовсе.
 *
 * Товар без рубрики встаёт в **товарный раздел с той же группой каталога** (слайс JR):
 * иначе «Продукты питания» стояли бы двумя плитками — рубричной и категорийной, — и
 * половина еды жила бы в одной, половина в другой. Нет такого раздела — плитка группы,
 * как до дерева.
 */
export function sectionKeyOf(
  tree: readonly RubricNode[],
  rubricId: string | null,
  category: string,
  kind: string | null = null,
): string {
  if (rubricId) {
    const nodes = allNodes(tree);
    const direction = nodes.find((n) => n.id === rubricId);
    if (direction) {
      const section = direction.level === "SECTION" ? direction : nodes.find((n) => n.id === direction.parentId);
      if (section) return `r:${section.slug}`;
    }
  }
  if (kind && branchOfKind(kind) === "goods") {
    const home = tree.find((s) => s.branch === "GOODS" && !s.archived && s.categoryKey === category);
    if (home) return `r:${home.slug}`;
  }
  return `c:${category}`;
}

export type BranchTile = { key: CatalogBranch; count: number };
export type SectionTile = { key: string; label: string | null; count: number; rubric: boolean };
export type DirectionTile = { key: string; label: string; count: number };

export function buildBranchTiles(combos: readonly CatalogCombo[]): BranchTile[] {
  const sums = new Map<CatalogBranch, number>();
  for (const c of combos) {
    const b = branchOfKind(c.kind);
    if (!b) continue;
    sums.set(b, (sums.get(b) ?? 0) + c.count);
  }
  return CATALOG_BRANCHES.filter((b) => (sums.get(b) ?? 0) > 0).map((b) => ({ key: b, count: sums.get(b) as number }));
}

export function buildSectionTiles(
  combos: readonly CatalogCombo[],
  tree: readonly RubricNode[],
  branch: CatalogBranch | null,
  locale: string,
): SectionTile[] {
  const sums = new Map<string, number>();
  for (const c of combos) {
    const b = branchOfKind(c.kind);
    if (!b || (branch && b !== branch)) continue;
    const key = sectionKeyOf(tree, c.rubricId, c.category, c.kind);
    sums.set(key, (sums.get(key) ?? 0) + c.count);
  }
  const tiles: SectionTile[] = [];
  // Рубричные разделы идут в порядке справочника, категорийные — следом: справочник
  // расставлен владельцем, а порядок категорий ничего не значит.
  for (const section of tree) {
    const key = `r:${section.slug}`;
    const count = sums.get(key);
    if (count) tiles.push({ key, label: rubricName(section.names, locale as Locale), count, rubric: true });
  }
  for (const [key, count] of sums) {
    if (key.startsWith("c:") && count > 0) tiles.push({ key, label: null, count, rubric: false });
  }
  return tiles;
}

export function buildDirectionTiles(
  combos: readonly CatalogCombo[],
  tree: readonly RubricNode[],
  sectionKey: string | null,
  locale: string,
): DirectionTile[] {
  const ref = parseSectionKey(sectionKey);
  if (!ref || ref.kind !== "rubric") return [];
  const section = tree.find((n) => n.slug === ref.key);
  if (!section) return [];
  const sums = new Map<string, number>();
  for (const c of combos) {
    if (!c.rubricId) continue;
    sums.set(c.rubricId, (sums.get(c.rubricId) ?? 0) + c.count);
  }
  return section.children
    .map((d) => ({ key: d.slug, label: rubricName(d.names, locale as Locale), count: sums.get(d.id) ?? 0 }))
    .filter((t) => t.count > 0);
}
