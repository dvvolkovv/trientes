// Снос организации целиком (проверочной или по решению владельца): `purge-tenant.ts <id>`.
import { loadServiceEnv } from "../src/env.js";
loadServiceEnv();
const { makeDb } = await import("../src/db.js");
const { purgeTenants } = await import("../src/core/purge.js");
const id = process.argv[2];
if (!id) { console.error("usage: purge-tenant.ts <tenantId>"); process.exit(1); }
const db = makeDb();
const n = await db.$transaction((tx) => purgeTenants(tx, { id }));
console.log(`purged ${n}`);
await db.$disconnect();
