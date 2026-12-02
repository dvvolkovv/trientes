import { config } from "dotenv";
config();
import { prisma } from "@/lib/prisma";
import { syncCgExchangeDetails } from "@/lib/sync/cg-exchange-details";

async function main() {
  const budget = Number(process.argv[2] ?? 5);
  const before = await prisma.exchange.count({ where: { source: "cg", pairsCount: null } });
  const marketsBefore = await prisma.exchangeMarket.count();
  const t0 = Date.now();
  const res = await syncCgExchangeDetails({ prisma: prisma as never, budget });
  console.log("итог:", JSON.stringify(res), `${Date.now() - t0}ms`);
  const after = await prisma.exchange.count({ where: { source: "cg", pairsCount: null } });
  const marketsAfter = await prisma.exchangeMarket.count();
  console.log(`без pairsCount: ${before} -> ${after}; строк рынков: ${marketsBefore} -> ${marketsAfter}`);
  const touched = await prisma.exchange.findMany({
    where: { source: "cg", detailsFetchedAt: { gte: new Date(t0) } },
    select: { id: true, name: true, pairsCount: true, currencies: true, _count: { select: { markets: true } } },
  });
  for (const t of touched) console.log(` • ${t.id}: пар ${t.pairsCount}, монет ${t.currencies}, строк рынков ${t._count.markets}`);
  await prisma.$disconnect();
}
void main();
