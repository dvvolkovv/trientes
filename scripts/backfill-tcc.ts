/**
 * Разовая раздача кодов TCC (слайс JV): каждой ветке без кода — следующий номер у
 * родителя, в порядке показа. Идемпотентно: повтор ничего не меняет. `--dump` — печать.
 */
import { prisma } from "../src/lib/prisma";
import { ensureRubricTcc } from "../src/lib/classification/assign";
import { formatTcc } from "../src/lib/classification/tcc";

const LEVEL_ORDER = { SECTION: 0, DIRECTION: 1, STYLE: 2 } as const;

async function main() {
  const rows = await prisma.rubric.findMany({
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: { id: true, level: true, branch: true, tccCode: true, names: true, slug: true },
  });
  rows.sort((a, b) => (a.branch === b.branch ? 0 : a.branch === "GOODS" ? -1 : 1) || LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
  let given = 0;
  for (const r of rows) {
    if (r.tccCode) continue;
    if (await ensureRubricTcc(r.id)) given++;
  }
  if (process.argv.includes("--dump")) {
    const all = await prisma.rubric.findMany({ orderBy: { tccCode: "asc" }, select: { tccCode: true, slug: true } });
    for (const r of all) console.log(r.tccCode ? formatTcc(r.tccCode) : "—", r.slug);
  }
  const missing = await prisma.rubric.count({ where: { tccCode: null } });
  console.log(`tcc: given ${given}, without code ${missing}`);
  await prisma.$disconnect();
}
main();
