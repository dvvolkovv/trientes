/**
 * Посев живого прогона слайса KO (админка продаж Trientes Books): временный владелец
 * платформы со свежим сеансом и вторым фактором и временная организация в Books (источник
 * `kolive`). Уборка — `scripts/ko-live-clean.ts`.
 */
import { prisma } from "@/lib/prisma";
import { randomBytes } from "node:crypto";
import { booksAdminCall } from "@/lib/books/admin";

const TAG = "kolive";

async function main() {
  const owner = await prisma.user.create({ data: { username: `${TAG}_owner`, name: "KO live owner", role: "OWNER", preferredLocale: "ru" } });
  await prisma.staffMfa.create({ data: { userId: owner.id, secretEnc: "x:x:x", confirmedAt: new Date() } });
  const token = randomBytes(24).toString("hex");
  const now = new Date();
  await prisma.session.create({ data: { sessionToken: token, userId: owner.id, expires: new Date(now.getTime() + 86_400_000), createdAt: now, mfaAt: now } });
  const k = await booksAdminCall("POST", "/admin/platform-keys", { name: "kolive", source: TAG });
  const key = String(k.body.key);
  const base = process.env.BOOKS_API_URL!.replace(/\/$/, "");
  const r = await fetch(`${base}/v1/tenants`, {
    method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ externalId: "c1", name: "KO live лавка", country: "AT", baseCurrency: "EUR", locale: "ru" }),
  }).then((x) => x.json());
  console.log(JSON.stringify({ token, tenant: r.tenant?.id, keyId: k.body.key_id, platformKey: key }));
}
main().finally(() => prisma.$disconnect());
