import type { DimensionKind, PrismaClient } from "@prisma/client";
import { audit, type Actor } from "../audit.js";

// Структура организации (слайс KU): филиалы, точки, кассы, склады, проекты, центры затрат.
// Одна дверь на API и панель. Строка проводки хранит аналитику и её предков на миг
// проводки; отчёт по аналитике берёт её **вместе с потомками** — поэтому точка, которую
// отнесли к филиалу позже, попадает в отчёт филиала и прошлыми проводками.

export const DIM_KINDS = ["BRANCH", "POINT", "CASH_DESK", "WAREHOUSE", "PROJECT", "COST_CENTER"] as const satisfies readonly DimensionKind[];

/** Кем может быть родитель: `null` — вершина. */
export const DIM_PARENT: Record<DimensionKind, readonly DimensionKind[] | null> = {
  BRANCH: null,
  POINT: ["BRANCH"],
  CASH_DESK: ["POINT", "BRANCH"],
  WAREHOUSE: ["POINT", "BRANCH"],
  PROJECT: ["PROJECT"],
  COST_CENTER: ["COST_CENTER"],
};

type Node = { id: string; parentId: string | null };

/** Аналитика и все её потомки (чистая): отчёт филиала видит строки его точек и касс. */
export function withDescendants(rootId: string, nodes: readonly Node[]): string[] {
  const kids = new Map<string, string[]>();
  for (const n of nodes) if (n.parentId) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n.id]);
  const out: string[] = [];
  const seen = new Set<string>();
  const stack = [rootId];
  while (stack.length && out.length < 5000) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id); out.push(id);
    stack.push(...(kids.get(id) ?? []));
  }
  return out;
}

/** Цикл: новый родитель — сама аналитика или её потомок. */
export function makesCycle(id: string, parentId: string, nodes: readonly Node[]): boolean {
  return withDescendants(id, nodes).includes(parentId);
}

export type DimFail = "parent_unknown" | "parent_kind_invalid" | "parent_cycle" | "code_taken" | "not_found";

async function checkParent(db: PrismaClient, tenantId: string, kind: DimensionKind, parent: string | null, selfId?: string): Promise<DimFail | null> {
  if (!parent) return null;
  const p = await db.dimension.findFirst({ where: { id: parent, tenantId } });
  if (!p) return "parent_unknown";
  const allowed = DIM_PARENT[kind];
  if (!allowed || !allowed.includes(p.kind)) return "parent_kind_invalid";
  if (selfId) {
    const nodes = await db.dimension.findMany({ where: { tenantId }, select: { id: true, parentId: true } });
    if (makesCycle(selfId, parent, nodes)) return "parent_cycle";
  }
  return null;
}

export async function createDimension(
  db: PrismaClient, tenantId: string, actor: Actor,
  b: { kind: DimensionKind; code: string; name: string; parent?: string | null },
) {
  const bad = await checkParent(db, tenantId, b.kind, b.parent ?? null);
  if (bad) return { ok: false as const, code: bad };
  try {
    const d = await db.dimension.create({ data: { tenantId, kind: b.kind, code: b.code, name: b.name, parentId: b.parent ?? null } });
    await audit(db, actor, "DIMENSION_CREATED", tenantId, { kind: d.kind, code: d.code });
    return { ok: true as const, dimension: d };
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return { ok: false as const, code: "code_taken" as const };
    throw e;
  }
}

/** Имя, архив и родитель; `parent: null` — отвязать, `undefined` — не трогать. */
export async function updateDimension(
  db: PrismaClient, tenantId: string, actor: Actor, id: string,
  b: { name?: string; archived?: boolean; parent?: string | null },
) {
  const d = await db.dimension.findFirst({ where: { id, tenantId } });
  if (!d) return { ok: false as const, code: "not_found" as const };
  if (b.parent !== undefined) {
    const bad = await checkParent(db, tenantId, d.kind, b.parent, d.id);
    if (bad) return { ok: false as const, code: bad };
  }
  await db.dimension.update({
    where: { id: d.id },
    data: {
      name: b.name,
      archivedAt: b.archived === undefined ? undefined : b.archived ? new Date() : null,
      parentId: b.parent === undefined ? undefined : b.parent,
    },
  });
  await audit(db, actor, "DIMENSION_UPDATED", tenantId, {
    kind: d.kind, code: d.code,
    ...(b.name !== undefined ? { name: b.name } : {}),
    ...(b.archived !== undefined ? { archived: b.archived } : {}),
    ...(b.parent !== undefined ? { parent: b.parent } : {}),
  });
  return { ok: true as const };
}

/** Аналитика с потомками для отчёта; чужая или выдуманная — `null`. */
export async function reportDimension(db: PrismaClient, tenantId: string, id: string | undefined) {
  if (!id) return null;
  const nodes = await db.dimension.findMany({ where: { tenantId }, select: { id: true, parentId: true, kind: true, name: true, code: true } });
  const root = nodes.find((n) => n.id === id);
  if (!root) return null;
  return { root, ids: withDescendants(root.id, nodes) };
}
