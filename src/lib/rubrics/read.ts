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
