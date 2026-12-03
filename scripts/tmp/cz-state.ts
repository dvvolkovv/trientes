import { config } from "dotenv";
config();
import { prisma } from "@/lib/prisma";
import { readyToRead, EMPTY_RETRY_MS } from "@/lib/sync/cg-exchange-details";

async function main() {
  const rows = await prisma.exchange.findMany({ select: { id: true, pairsCount: true, detailsFetchedAt: true } });
  const withNumbers = rows.filter((r) => r.pairsCount !== null).length;
  const asked = rows.filter((r) => r.detailsFetchedAt !== null).length;
  const parked = rows.length - readyToRead(rows, new Date()).length;
  const markets = await prisma.exchangeMarket.count();
  const exWithMarkets = (await prisma.exchangeMarket.groupBy({ by: ["exchangeId"] })).length;
  console.log(`каталог ${rows.length}: с числами ${withNumbers}, спрошено ${asked}, в недельном отстойнике ${parked}`);
  console.log(`строк рынков ${markets} у ${exWithMarkets} бирж`);
  console.log(`отстойник — ${EMPTY_RETRY_MS / 86400000} сут`);
  await prisma.$disconnect();
}
void main();
