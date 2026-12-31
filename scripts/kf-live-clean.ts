/** Уборка живого прогона KF (организацию в Books сносит books/scripts/purge-tenant.ts). */
import { prisma } from "../src/lib/prisma";
async function main() {
  const r = await prisma.company.deleteMany({ where: { displayName: "kflive лавка" } });
  const u = await prisma.user.deleteMany({ where: { username: { startsWith: "kflive_" } } });
  console.log(`companies ${r.count}, users ${u.count}`);
}
main().finally(() => prisma.$disconnect());
