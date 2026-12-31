/** Уборка живого прогона KG; организацию в Books сносит books/scripts/purge-tenant.ts по печатному номеру. */
import { prisma } from "../src/lib/prisma";
async function main() {
  const cos = await prisma.company.findMany({ where: { displayName: "kglive лавка" }, select: { booksTenantId: true } });
  for (const c of cos) if (c.booksTenantId) console.log(`tenant ${c.booksTenantId}`);
  const r = await prisma.company.deleteMany({ where: { displayName: "kglive лавка" } });
  const u = await prisma.user.deleteMany({ where: { username: { startsWith: "kglive_" } } });
  console.log(`companies ${r.count}, users ${u.count}`);
}
main().finally(() => prisma.$disconnect());
