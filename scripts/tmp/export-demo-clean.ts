/**
 * Уборка за `export-demo-seed.ts`: снимает все временные записи выгрузки.
 *   npx tsx scripts/tmp/export-demo-clean.ts
 */
import { rmSync } from "node:fs";
import { prisma } from "../../src/lib/prisma";

const TAG = "expdemo";

async function main() {
  const companies = await prisma.company.findMany({ where: { legalName: { startsWith: TAG } }, select: { id: true } });
  const points = await prisma.companyPoint.findMany({ where: { companyId: { in: companies.map((c) => c.id) } }, select: { id: true } });
  const products = await prisma.product.findMany({ where: { slug: { startsWith: TAG } }, select: { id: true } });
  const ids = [...companies.map((c) => c.id), ...points.map((p) => p.id), ...products.map((p) => p.id)];
  const cases = await prisma.complianceCase.deleteMany({ where: { subjectId: { in: ids } } });
  const comp = await prisma.company.deleteMany({ where: { id: { in: companies.map((c) => c.id) } } });
  const prod = await prisma.product.deleteMany({ where: { id: { in: products.map((p) => p.id) } } });
  const users = await prisma.user.deleteMany({ where: { username: { startsWith: `${TAG}_` } } });
  for (const c of companies) rmSync(`/var/www/trientes-uploads/companies/${c.id}`, { recursive: true, force: true });
  rmSync(`/var/www/trientes-uploads/products/${TAG}-photo.png`, { force: true });
  rmSync(`/var/www/trientes-uploads/ads/${TAG}-banner.png`, { force: true });
  console.log(JSON.stringify({ cases: cases.count, companies: comp.count, products: prod.count, users: users.count }));
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
