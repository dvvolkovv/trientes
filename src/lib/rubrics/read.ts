/**
 * Чтение справочника рубрик. Одним запросом по мелкой таблице (десятки строк), без
 * кэша: справочник правит владелец, и прочитанное из кэша дерево показывало бы ему
 * прежний состав ровно в ту минуту, когда он завёл новое направление.
 */
import { prisma } from "@/lib/prisma";
import { buildRubricTree, productClassification, type RubricNode, type RubricRow } from "@/lib/rubrics/tree";

const SELECT = {
  id: true,
  slug: true,
  level: true,
  branch: true,
  parentId: true,
  names: true,
  naceCode: true,
  gpcCode: true,
  unspscCode: true,
  tccCode: true,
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

/** Предложения веток для экрана владельца (слайс JS): ждущие и последние решённые. */
export async function readRubricProposals() {
  const [pending, decided] = await Promise.all([
    prisma.rubricProposal.findMany({
      where: { status: "PENDING" },
      orderBy: { createdAt: "asc" },
      take: 100,
      include: {
        supports: {
          orderBy: { createdAt: "asc" },
          select: { note: true, createdAt: true, productId: true, company: { select: { id: true, displayName: true } } },
        },
      },
    }),
    prisma.rubricProposal.findMany({
      where: { status: { not: "PENDING" } },
      orderBy: { decidedAt: "desc" },
      take: 10,
      select: { id: true, name: true, status: true, decisionReason: true, decidedAt: true, parentId: true, _count: { select: { supports: true } } },
    }),
  ]);
  return { pending, decided };
}

/**
 * Коды GS1 GPC и UNSPSC позиции (слайс JU). Читается вся таблица — она мелкая (две сотни
 * строк), а код берётся вверх по дереву, и путь до него заранее не известен.
 */
export async function readProductClassification(rubricId: string | null, styleIds: readonly string[]) {
  if (!rubricId) return null;
  const all = await prisma.rubric.findMany({ select: { id: true, parentId: true, gpcCode: true, unspscCode: true } });
  const byId = new Map(all.map((r) => [r.id, r]));
  const c = productClassification(rubricId, styleIds, byId);
  return c.gpc || c.unspsc ? c : null;
}
