import { PrismaClient } from "@prisma/client";
const p = new PrismaClient();
async function main() {
  const bad = await p.coinCardChainFacts.findMany({ where: { checkError: { not: null } }, select: { chain: true, checkError: true, checkedAt: true } });
  console.log("ошибки фактов:", bad);
  await p.$disconnect();
}
main();
