// Сверка кошельков с цепью руками: `npx tsx scripts/chain-sweep.ts` (слайс KL).
import { loadServiceEnv } from "../src/env.js";
loadServiceEnv();
const { makeDb } = await import("../src/db.js");
const { runChainSweep } = await import("../src/chain/reconcile.js");
const db = makeDb();
console.log(await runChainSweep(db, { pauseMs: 300 }));
await db.$disconnect();
