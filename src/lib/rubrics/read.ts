/**
 * Чтение справочника рубрик. Одним запросом по мелкой таблице (десятки строк), без
 * кэша: справочник правит владелец, и прочитанное из кэша дерево показывало бы ему
 * прежний состав ровно в ту минуту, когда он завёл новое направление.
 */
import { prisma } from "@/lib/prisma";
import { buildRubricTree, type RubricNode, type RubricRow } from "@/lib/rubrics/tree";

const SELECT = {
  id: true,
  slug: true,
  level: true,
  branch: true,
  parentId: true,
  names: true,
  naceCode: true,
  categoryKey: true,
  fieldKeys: true,
  customFields: true,
  formats: true,
  sortOrder: true,
  archivedAt: true,
} as const;

export async function readRubricTree(opts: { includeArchived?: boolean } = {}): Promise<RubricNode[]> {
  const rows = await prisma.rubric.findMany({
    where: opts.includeArchived ? {} : { archivedAt: null },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: SELECT,
  });
  return buildRubricTree(rows as unknown as RubricRow[]);
}

/** Сколько паспортов висит на направлении — экран администратора говорит это числом. */
export async function readRubricUsage(): Promise<Map<string, number>> {
  const rows = await prisma.product.groupBy({
    by: ["rubricId"],
    where: { rubricId: { not: null }, deletedAt: null },
    _count: { _all: true },
  });
  return new Map(rows.filter((r) => r.rubricId).map((r) => [r.rubricId as string, r._count._all]));
}
