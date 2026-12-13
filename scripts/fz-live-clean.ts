/** Уборка живого прогона FZ: всё, что завёл `fz-live-seed.ts`. */
import "dotenv/config";
import { prisma } from "@/lib/prisma";

const TAG = "fzlive";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: `${TAG}_` } },
    select: { id: true },
  });
  const companies = await prisma.company.findMany({
    where: { displayName: { startsWith: "FZ студия" } },
    select: { id: true },
  });
  const ids = companies.map((c) => c.id);
  const products = await prisma.product.findMany({
    where: { slug: { startsWith: `${TAG}-` } },
    select: { id: true },
  });

  await prisma.shopOrder.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.sale.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.classBooking.deleteMany({ where: { slot: { companyId: { in: ids } } } });
  await prisma.classSlot.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.productOffer.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.product.deleteMany({ where: { id: { in: products.map((p) => p.id) } } });
  await prisma.companyPayLink.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.companyActionLog.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.companyEvent.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.companyPoint.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.companyMember.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.companyTeamRole.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.company.deleteMany({ where: { id: { in: ids } } });
  await prisma.session.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
  await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
  console.log(JSON.stringify({ users: users.length, companies: ids.length, products: products.length }));
}

main().finally(() => prisma.$disconnect());
