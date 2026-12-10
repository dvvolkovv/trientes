/**
 * Уборка живого прогона слайса FG: снимает всё, что завёл `fg-live-seed.ts`.
 *
 * Учётные записи сносятся обычным `delete` — каскады схемы и есть то, что слайс
 * проверяет; остатки предприятия (чеки, занятия, паспорта) снимаются явно.
 */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "../src/lib/prisma";
import { avatarRoot } from "../src/lib/avatar";
import { dossierRoot } from "../src/lib/specialists/dossier-files";

const TAG = "fglive";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: `${TAG}_` } },
    select: { id: true, username: true },
  });
  const ids = users.map((u) => u.id);
  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: `${TAG} ` } },
    select: { id: true },
  });
  const companyIds = companies.map((c) => c.id);
  const products = await prisma.product.findMany({
    where: { slug: { startsWith: `${TAG}-` } },
    select: { id: true },
  });
  const productIds = products.map((p) => p.id);

  await prisma.serviceOrderQuote.deleteMany({
    where: { order: { OR: [{ specialistUserId: { in: ids } }, { customerUserId: { in: ids } }] } },
  });
  await prisma.serviceOrder.deleteMany({
    where: { OR: [{ specialistUserId: { in: ids } }, { customerUserId: { in: ids } }] },
  });
  await prisma.specialistMessage.deleteMany({
    where: { thread: { OR: [{ specialistUserId: { in: ids } }, { customerUserId: { in: ids } }] } },
  });
  await prisma.specialistThread.deleteMany({
    where: { OR: [{ specialistUserId: { in: ids } }, { customerUserId: { in: ids } }] },
  });
  await prisma.customerMessage.deleteMany({ where: { thread: { companyId: { in: companyIds } } } });
  await prisma.customerThread.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.passVisit.deleteMany({ where: { pass: { companyId: { in: companyIds } } } });
  await prisma.pass.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.courseAccess.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.saleLine.deleteMany({ where: { sale: { companyId: { in: companyIds } } } });
  await prisma.sale.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.classWaitlist.deleteMany({ where: { slot: { companyId: { in: companyIds } } } });
  await prisma.classBooking.deleteMany({ where: { slot: { companyId: { in: companyIds } } } });
  await prisma.classSlot.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.productReview.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.productQuestion.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.productOffer.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.productEdit.deleteMany({ where: { productId: { in: productIds } } });
  await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  await prisma.miniPassport.deleteMany({ where: { authorUserId: { in: ids } } });
  await prisma.specialistDocument.deleteMany({ where: { userId: { in: ids } } });
  await prisma.specialistProfile.deleteMany({ where: { userId: { in: ids } } });
  await prisma.companyFollow.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.companyActionLog.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.companyPoint.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.companyMember.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
  await prisma.adminAuditLog.deleteMany({ where: { actorId: { in: ids } } });
  // Строка журнала переживает автора (слайс FG): у снесённой учётки `actorId` уже null,
  // и по автору её не найти — убираем по цели.
  await prisma.adminAuditLog.deleteMany({ where: { targetId: { startsWith: TAG } } });
  // Запись каталога финтеха тоже переживает владельца: снимаем по ключу.
  await prisma.fintechCompany.deleteMany({ where: { slug: { startsWith: `${TAG}-` } } });
  const removed = await prisma.user.deleteMany({ where: { id: { in: ids } } });

  for (const id of ids) {
    await rm(join(avatarRoot(), id), { recursive: true, force: true }).catch(() => {});
    await rm(join(dossierRoot(), id), { recursive: true, force: true }).catch(() => {});
  }

  console.log(JSON.stringify({ users: removed.count, companies: companyIds.length, products: productIds.length }));
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
