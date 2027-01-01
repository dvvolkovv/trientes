/** Уборка живого прогона LB; организации в Books сносит books/scripts/purge-tenant.ts по печатным номерам. */
import { prisma } from "../src/lib/prisma";
async function main() {
  const where = { displayName: { startsWith: "lblive " } };
  for (const c of await prisma.company.findMany({ where, select: { booksTenantId: true } })) if (c.booksTenantId) console.log(`tenant ${c.booksTenantId}`);
  const r = await prisma.company.deleteMany({ where });
  const u = await prisma.user.deleteMany({ where: { username: { startsWith: "lblive_" } } });
  console.log(`companies ${r.count}, users ${u.count}`);
}
main().finally(() => prisma.$disconnect());
