/** Уборка живого прогона слайса FU. */
import { prisma } from "../src/lib/prisma";
const TAG = "fulive";
async function main() {
  const orders = await prisma.shopOrder.deleteMany({ where: { product: { slug: { startsWith: TAG } } } });
  await prisma.product.deleteMany({ where: { slug: { startsWith: TAG } } });
  const cs = await prisma.company.findMany({ where: { legalName: { startsWith: TAG } }, select: { id: true } });
  for (const c of cs) await prisma.company.delete({ where: { id: c.id } });
  const us = await prisma.user.deleteMany({ where: { username: { startsWith: TAG } } });
  console.log("убрано: заказов", orders.count, "· предприятий", cs.length, "· записей", us.count);
}
main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
