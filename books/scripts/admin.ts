// Админка продаж из командной строки (до своего экрана): ключ платформы и список.
//   npx tsx scripts/admin.ts platform-key <source> <name>   — ключ показывается один раз
//   npx tsx scripts/admin.ts tenants
import { loadServiceEnv } from "../src/env.js";
loadServiceEnv();
const { makeDb } = await import("../src/db.js");
import { newKey } from "../src/keys.js";
import { audit } from "../src/audit.js";

const db = makeDb();
const [cmd, a, b] = process.argv.slice(2);
if (cmd === "platform-key" && a && b) {
  const k = newKey("p");
  const row = await db.apiKey.create({ data: { scope: "PLATFORM", source: a, name: b, prefix: k.prefix, hash: k.hash } });
  await audit(db, { kind: "SYSTEM", id: null }, "PLATFORM_KEY_ISSUED", null, { keyId: row.id, source: a });
  console.log(k.key);
} else if (cmd === "tenants") {
  for (const t of await db.tenant.findMany({ orderBy: { createdAt: "asc" } }))
    console.log(t.id, t.status, t.planKey, t.country ?? "-", t.source, t.externalId, t.name);
} else {
  console.error("usage: platform-key <source> <name> | tenants");
  process.exitCode = 2;
}
await db.$disconnect();
