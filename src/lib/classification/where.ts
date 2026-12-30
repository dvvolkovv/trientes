/**
 * Условия запроса по кодам Trientes (слайс JV): код класса — по началу, номер позиции —
 * точно. Одно правило на каталог, комбо ступеней и открытый API — второе разошлось бы
 * с первым в первый же день (урок BX).
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { parseGtin } from "@/lib/products/gtin";
import { categoriesForPrefix, parseTccQuery, parseTrientesNo } from "@/lib/classification/tcc";

/** Ни одной строки: условие, которое не выполняется никогда. */
const NOTHING: Prisma.ProductWhereInput = { id: "__none__" };

/**
 * Позиции под набранным началом кода. Ветки — справочник в несколько сотен строк, поэтому
 * сперва ищем ветки, потом позиции по ним. `C…` — группы каталога у позиций без рубрики.
 */
export async function classWhere(prefix: string): Promise<Prisma.ProductWhereInput> {
  if (prefix.startsWith("C")) {
    const cats = categoriesForPrefix(prefix);
    return cats.length ? { rubricId: null, category: { in: cats } } : NOTHING;
  }
  const ids = (
    await prisma.rubric.findMany({ where: { tccCode: { startsWith: prefix } }, select: { id: true } })
  ).map((r) => r.id);
  if (!ids.length) return NOTHING;
  return { OR: [{ rubricId: { in: ids } }, { rubricStyleIds: { hasSome: ids } }] };
}

/**
 * Набранное в поиске — код? Штрихкод, номер позиции или код класса. `exact` — искали
 * одну вещь, и каталог показывает её даже вариантом (у варианта свой номер и свой
 * штрихкод, как у сканера BB-2). Не код — `null`, и поиск идёт по словам.
 */
export async function codeQueryWhere(q: string): Promise<{ where: Prisma.ProductWhereInput; exact: boolean } | null> {
  const gtin = parseGtin(q);
  if (gtin) return { where: { gtin }, exact: true };
  const no = parseTrientesNo(q);
  if (no === "bad_check") return { where: NOTHING, exact: true };
  if (no) return { where: no.kind === "P" ? { trientesNo: no.n } : NOTHING, exact: true };
  const prefix = parseTccQuery(q);
  if (prefix) return { where: await classWhere(prefix), exact: false };
  return null;
}

/** Ветки с кодами для `productTcc`: несколько сотен строк, одним запросом. */
export async function readTccMap(): Promise<Map<string, { parentId: string | null; tccCode: string | null }>> {
  const rows = await prisma.rubric.findMany({ select: { id: true, parentId: true, tccCode: true } });
  return new Map(rows.map((r) => [r.id, { parentId: r.parentId, tccCode: r.tccCode }]));
}
