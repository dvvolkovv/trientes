/**
 * Выдача кода TCC ветке дерева (слайс JV). Одна дверь на все пути заведения ветки:
 * экран справочника, одобрение предложенной ветки (JS), посевы и разовая раздача.
 * Номер берётся у счётчика родителя внутри транзакции — два заведения разом не получат
 * один код, а удалённая временная ветка свой номер не вернёт.
 */
import { prisma } from "@/lib/prisma";
import { childTcc, sectionTcc } from "@/lib/classification/tcc";
import type { Prisma } from "@prisma/client";

type Tx = Prisma.TransactionClient;

async function nextNumber(tx: Tx, key: string): Promise<number> {
  const row = await tx.tccCounter.upsert({
    where: { key },
    create: { key, last: 1 },
    update: { last: { increment: 1 } },
    select: { last: true },
  });
  return row.last;
}

/**
 * Код ветки: уже есть — он и возвращается, нет — выдаётся (родителю первым, если у него
 * кода ещё нет). Ветка без родителя нужного вида кода не получает.
 */
export async function ensureRubricTcc(id: string, depth = 0): Promise<string | null> {
  if (depth > 3) return null;
  const row = await prisma.rubric.findUnique({
    where: { id },
    select: { tccCode: true, level: true, branch: true, parentId: true },
  });
  if (!row) return null;
  if (row.tccCode) return row.tccCode;
  const parentCode = row.parentId ? await ensureRubricTcc(row.parentId, depth + 1) : null;
  if (row.level !== "SECTION" && !parentCode) return null;

  return prisma.$transaction(async (tx) => {
    const again = await tx.rubric.findUnique({ where: { id }, select: { tccCode: true } });
    if (again?.tccCode) return again.tccCode;
    const letter = row.branch === "GOODS" ? "G" : "S";
    const code =
      row.level === "SECTION"
        ? sectionTcc(letter, await nextNumber(tx, `SECTION:${letter}`))
        : childTcc(parentCode!, row.level === "DIRECTION" ? "DIRECTION" : "STYLE", await nextNumber(tx, row.parentId!));
    await tx.rubric.update({ where: { id }, data: { tccCode: code } });
    return code;
  });
}

/** Сбой выдачи кода заведение ветки не роняет: разовая раздача подберёт её (приём AN). */
export async function ensureRubricTccSafe(id: string): Promise<void> {
  try {
    await ensureRubricTcc(id);
  } catch (e) {
    console.error("[tcc] assign failed", id, e);
  }
}
