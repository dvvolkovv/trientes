/**
 * Уборка за картинками ИИ (слайс GL).
 *
 * Два дела, и оба про честность состояния:
 *   1. черновики старше суток удаляются — они приватны и нужны ровно на время выбора
 *      «добавить или переделать» (решение владельца);
 *   2. задание, повисшее в `PENDING`/`RUNNING`, помечается сорвавшимся — веб
 *      перезапускается при каждой выкладке (сборка переключается двумя `mv`, FT), и
 *      работа того процесса не продолжится, а строка держала бы слот суток молча.
 *
 * Молчит, когда делать нечего (правило AA): отчёт на двадцать одинаковых строк
 * перестают читать.
 */
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "@/lib/prisma";
import { draftRoot } from "@/lib/products/image-jobs";
import { IMAGE_JOB_STUCK_MS } from "@/lib/products/image-rules";

const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

export async function runImageDraftSweep(): Promise<{ stuck: number; removed: number }> {
  const now = Date.now();

  // Повисшие задания: цену оставляем как есть (резерв уже списан — за рисование могли
  // и заплатить), слот суток такая строка возвращает по правилу счёта.
  const stuckRows = await prisma.productImageJob.findMany({
    where: {
      status: { in: ["PENDING", "RUNNING"] },
      createdAt: { lt: new Date(now - IMAGE_JOB_STUCK_MS) },
    },
    select: { id: true },
  });
  if (stuckRows.length > 0) {
    await prisma.productImageJob.updateMany({
      where: { id: { in: stuckRows.map((r) => r.id) } },
      data: { status: "FAILED", failReason: "stuck", finishedAt: new Date() },
    });
  }

  // Старые черновики. Каталог назван номером задания, поэтому решает база, а не время
  // файла: каталогов десятки в сутки, и запрос на каждый дешевле, чем правило «по дате
  // файла», которое однажды снесло бы свежий черновик идущей работы.
  let removed = 0;
  const root = draftRoot();
  const dirs = await readdir(root).catch(() => [] as string[]);
  for (const dir of dirs) {
    const job = await prisma.productImageJob.findUnique({
      where: { id: dir },
      select: { createdAt: true },
    });
    // Осиротевший каталог (строку унесло удаление предприятия) или старше суток.
    if (job && now - job.createdAt.getTime() < DRAFT_TTL_MS) continue;
    await rm(join(root, dir), { recursive: true, force: true }).catch(() => undefined);
    removed += 1;
    if (job) {
      await prisma.productImageJob.update({
        where: { id: dir },
        data: { resultName: null },
      });
    }
  }

  if (stuckRows.length > 0 || removed > 0) {
    console.log(`image drafts swept: ${removed} removed, ${stuckRows.length} stuck`);
  }
  return { stuck: stuckRows.length, removed };
}
