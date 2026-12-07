/** Уборка живого прогона EK: всё посеянное снимается, включая файлы и карантин. */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "../src/lib/prisma";

const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? "/var/www/trientes-uploads/products";
const AD_ROOT = process.env.AD_MEDIA_ROOT ?? "/var/www/trientes-uploads/ads";
const QUARANTINE = process.env.MEDIA_QUARANTINE_ROOT ?? "/var/www/trientes-private/quarantine";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: "eklive_" } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  const companies = await prisma.company.findMany({
    where: { ownerUserId: { in: ids } },
    select: { id: true },
  });

  const claims = await prisma.mediaClaim.findMany({
    where: { path: { contains: "eklive" } },
    select: { id: true },
  });
  // Жалобы ищутся и по пути предприятия: имя файла его не содержит.
  const byCompany = await prisma.mediaClaim.findMany({
    where: { OR: companies.map((c) => ({ path: { contains: c.id } })) },
    select: { id: true },
  });
  const claimIds = [...new Set([...claims, ...byCompany].map((c) => c.id))];
  for (const id of claimIds) {
    await rm(join(QUARANTINE, id), { recursive: true, force: true });
  }
  await prisma.complianceCase.deleteMany({
    where: { subjectType: "MEDIA_CLAIM", subjectId: { in: claimIds } },
  });
  await prisma.mediaClaim.deleteMany({ where: { id: { in: claimIds } } });

  for (const c of companies) {
    await rm(join(ROOT, c.id), { recursive: true, force: true });
    await rm(join(AD_ROOT, c.id), { recursive: true, force: true });
    await prisma.mediaAsset.deleteMany({ where: { companyId: c.id } });
    await prisma.companyAd.deleteMany({ where: { companyId: c.id } });
  }
  await prisma.product.deleteMany({ where: { slug: { startsWith: "eklive-" } } });
  await prisma.company.deleteMany({ where: { id: { in: companies.map((c) => c.id) } } });
  await prisma.adminNotification.deleteMany({ where: { kind: "MEDIA_CLAIMED" } });
  // Строки аудита чистим **до** записей людей: у `actorId` стоит `ON DELETE RESTRICT`,
  // и запись прогона с решением по жалобе блокирует удаление (болезнь, записанная в AU).
  await prisma.adminAuditLog.deleteMany({ where: { actorId: { in: ids } } });
  await prisma.staffGrant.deleteMany({ where: { userId: { in: ids } } });
  await prisma.staffMfa.deleteMany({ where: { userId: { in: ids } } });
  await prisma.staffMember.deleteMany({ where: { userId: { in: ids } } });
  await prisma.session.deleteMany({ where: { userId: { in: ids } } });
  await prisma.account.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log(JSON.stringify({ users: ids.length, companies: companies.length, claims: claimIds.length }));
}

main().finally(() => prisma.$disconnect());
