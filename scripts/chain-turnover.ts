/**
 * Прогон оборота в сети руками: `npx tsx scripts/chain-turnover.ts [--dump]`.
 */
import { prisma } from "../src/lib/prisma";
import { runChainTurnover } from "../src/lib/sync/chain-turnover-run";
import { readChainTurnover24h } from "../src/lib/chain-turnover-read";

async function main() {
  if (process.argv.includes("--dump")) {
    const view = await readChainTurnover24h("taler");
    console.log(view ? JSON.stringify(view, null, 2) : "кусков пока нет");
    return;
  }
  const t0 = Date.now();
  const stats = await runChainTurnover();
  for (const s of stats) {
    console.log(
      `${s.chain}: блоков ${s.blocks}, переводов ${s.transfers}, оборот ${s.coinVolume}` +
        `${s.missed ? `, не увидели ${s.missed}` : ""}${s.error ? `, сбой ${s.error}` : ""}`,
    );
  }
  console.log(`за ${((Date.now() - t0) / 1000).toFixed(1)} с`);
  const view = await readChainTurnover24h("taler");
  if (view) {
    console.log(
      `окно: ${view.full ? "полные сутки" : `с ${view.from.toISOString()}`} · ` +
        `оборот ${view.coin.toLocaleString("en-US", { maximumFractionDigits: 4 })} TAL · ` +
        `переводов ${view.transfers}`,
    );
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
