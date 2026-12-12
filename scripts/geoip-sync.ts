/** Обновить базу «адрес → страна» руками: `npx tsx scripts/geoip-sync.ts [--force]`. */
import "dotenv/config";
import { syncGeoip } from "@/lib/geoip/sync";
import { geoipStats } from "@/lib/geoip/store";

async function main() {
  const force = process.argv.includes("--force");
  const before = await geoipStats();
  console.log("before:", before);
  const res = await syncGeoip({ force });
  console.log("sync:", res);
  console.log("after:", await geoipStats());
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
