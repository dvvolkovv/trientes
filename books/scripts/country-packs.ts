// Страновые пакеты из командной строки (слайс KM).
//   npx tsx scripts/country-packs.ts seed        — завести и обновить посев (правленое руками не трогает)
//   npx tsx scripts/country-packs.ts dump [XX]   — что лежит
import { loadServiceEnv } from "../src/env.js";
loadServiceEnv();
const { makeDb } = await import("../src/db.js");
const { seedPacks } = await import("../src/country/rules.js");
const { readPackValues } = await import("../src/country/params.js");

const db = makeDb();
const [cmd, c] = process.argv.slice(2);
if (cmd === "seed") console.log(JSON.stringify(await seedPacks(db)));
else if (cmd === "dump") {
  for (const p of await db.countryPack.findMany({ where: c ? { country: c.toUpperCase() } : {}, orderBy: { country: "asc" } })) {
    const v = readPackValues(p.values);
    console.log(p.country, p.currency, p.status, p.checkedOn, `${Object.keys(v).length} params`, p.editedKeys.length ? `edited: ${p.editedKeys.join(",")}` : "");
    if (c) for (const [k, e] of Object.entries(v)) console.log("  ", k, JSON.stringify(e.value), e.source ?? "");
  }
} else { console.error("usage: seed | dump [XX]"); process.exitCode = 2; }
await db.$disconnect();
