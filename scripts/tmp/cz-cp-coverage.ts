import { config } from "dotenv";
config();
import { prisma } from "@/lib/prisma";
import { cgGet } from "@/lib/coingecko-http";

async function main() {
  const known = new Map<string, string>();
  for (let page = 1; page <= 4; page++) {
    const raw = (await cgGet("/exchanges", { per_page: "250", page: String(page) })) as Array<{ id?: unknown; name?: unknown }>;
    if (!Array.isArray(raw) || raw.length === 0) break;
    for (const r of raw) if (typeof r.id === "string") known.set(r.id, typeof r.name === "string" ? r.name : "");
    if (raw.length < 250) break;
  }
  const cp = await prisma.exchange.findMany({ where: { source: "cp" }, select: { id: true, name: true, pairsCount: true } });
  const byId = cp.filter((c) => known.has(c.id));
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const nameIndex = new Map<string, string[]>();
  for (const [id, name] of known) {
    const k = norm(name);
    nameIndex.set(k, [...(nameIndex.get(k) ?? []), id]);
  }
  const byName = cp.filter((c) => !known.has(c.id) && (nameIndex.get(norm(c.name))?.length ?? 0) === 1);
  console.log(`cp-строк ${cp.length}; CoinGecko знает по ключу ${byId.length}, по единственному совпадению имени ${byName.length}`);
  console.log("по ключу:", byId.slice(0, 8).map((b) => b.id).join(", "));
  console.log("по имени:", byName.slice(0, 10).map((b) => `${b.id}→${nameIndex.get(norm(b.name))![0]}`).join(", "));
  console.log("без чисел среди них:", [...byId, ...byName].filter((x) => x.pairsCount === null).length);
  await prisma.$disconnect();
}
void main();
