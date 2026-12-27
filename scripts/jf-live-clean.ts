/** Уборка живого прогона JF: всё, что завёл `jf-live-seed.ts`, и то, что прогон завёл экраном. */
import "dotenv/config";
import { prisma } from "@/lib/prisma";

const TAG = "jflive";

async function main() {
  const users = await prisma.user.findMany({ where: { username: { startsWith: `${TAG}_` } }, select: { id: true } });
  const companies = await prisma.company.findMany({ where: { displayName: { startsWith: "JF массажный" } }, select: { id: true } });
  const ids = companies.map((c) => c.id);
  const products = await prisma.product.findMany({ where: { createdByCompanyId: { in: ids } }, select: { id: true } });
  const pids = products.map((p) => p.id);
  await prisma.shopOrder.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.passVisit.deleteMany({ where: { pass: { companyId: { in: ids } } } }).catch(() => null);
  await prisma.pass.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.saleLine.deleteMany({ where: { sale: { companyId: { in: ids } } } });
  await prisma.sale.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.userNotification.deleteMany({ where: { companyId: { in: ids } } }).catch(() => null);
  await prisma.classBooking.deleteMany({ where: { slot: { companyId: { in: ids } } } });
  await prisma.classSlot.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.productOffer.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.productEdit.deleteMany({ where: { productId: { in: pids } } });
  await prisma.mediaAsset.deleteMany({ where: { companyId: { in: ids } } }).catch(() => null);
  await prisma.product.deleteMany({ where: { id: { in: pids } } });
  await prisma.companyPayLink.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.companyActionLog.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.companyEvent.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.companyPoint.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.companyMember.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.company.deleteMany({ where: { id: { in: ids } } });
  await prisma.session.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
  await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
  console.log(JSON.stringify({ users: users.length, companies: ids.length, products: pids.length }));
}

main().finally(() => prisma.$disconnect());
