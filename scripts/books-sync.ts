/**
 * Перенос журнала проводок в Trientes Books и сверка руками (слайс KF).
 *   npx tsx scripts/books-sync.ts                 — все предприятия с валютой учёта
 *   npx tsx scripts/books-sync.ts --company=<id>  — одно
 *   --dump                                        — печатать каждое предприятие подробно
 */
import "dotenv/config";
import { runBooksSync, syncCompanyToBooks } from "../src/lib/books/sync";
import { prisma } from "../src/lib/prisma";

const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split("=")[1];
const dump = process.argv.includes("--dump");

async function main() {
  const one = arg("company");
  if (one) {
    console.log(JSON.stringify(await syncCompanyToBooks(one), null, 2));
    return;
  }
  const r = await runBooksSync();
  if (!r.configured) { console.log("BOOKS_API_URL / BOOKS_PLATFORM_KEY не заданы — переносить некуда"); return; }
  console.log(`предприятий ${r.companies}: проведено ${r.posted}, уже было ${r.existing}, изменились ${r.conflicts}, сбоев ${r.failed}, расхождений сверки ${r.diffs}`);
  if (dump) for (const x of r.results) console.log(JSON.stringify(x, null, 2));
}

main().finally(async () => { await prisma.$disconnect(); process.exit(0); });
