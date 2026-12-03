/**
 * Уборка после живого прогона слайса DB: временные записи уходят каскадом
 * вместе с профилем, сеансами и нитками переписки.
 *
 *   npx tsx scripts/pro-live-clean.ts
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const res = await prisma.user.deleteMany({ where: { username: { in: ["dblive_pro", "dblive_cust"] } } });
  console.log(`removed users: ${res.count}`);
  const left = await prisma.specialistProfile.count();
  const threads = await prisma.specialistThread.count();
  console.log(`specialist profiles left: ${left}, threads left: ${threads}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
