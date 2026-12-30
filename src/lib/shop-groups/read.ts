/**
 * Чтение своих групп витрины (слайс JT). Правила — в `rules.ts`, здесь только база.
 */
import { prisma } from "@/lib/prisma";
import { groupMembers, readShopGroupRule, type GroupDef, type GroupFacts } from "@/lib/shop-groups/rules";

export type ShopGroupRow = {
  id: string;
  name: string;
  kind: "MANUAL" | "RULE";
  rule: unknown;
  sortOrder: number;
  productIds: string[];
};

export async function readShopGroups(companyId: string): Promise<ShopGroupRow[]> {
  const rows = await prisma.shopGroup.findMany({
    where: { companyId },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      name: true,
      kind: true,
      rule: true,
      sortOrder: true,
      items: { select: { productId: true }, orderBy: { addedAt: "asc" } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    kind: r.kind,
    rule: r.rule,
    sortOrder: r.sortOrder,
    productIds: r.items.map((i) => i.productId),
  }));
}

export function groupDefOf(row: ShopGroupRow): GroupDef {
  return row.kind === "MANUAL"
    ? { id: row.id, kind: "MANUAL", productIds: row.productIds }
    : { id: row.id, kind: "RULE", rule: readShopGroupRule(row.rule) };
}

/**
 * Полки витрины с числом позиций. Пустая полка покупателю не показывается вовсе:
 * кнопка, ведущая в «тут ничего нет», — обманка (правило BI).
 */
export function showcaseShelves<T extends GroupFacts>(
  groups: readonly ShopGroupRow[],
  offers: readonly T[],
): { id: string; name: string; members: T[] }[] {
  return groups
    .map((g) => ({ id: g.id, name: g.name, members: groupMembers(groupDefOf(g), offers) }))
    .filter((g) => g.members.length > 0);
}
