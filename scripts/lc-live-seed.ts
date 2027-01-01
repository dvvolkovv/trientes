/**
 * Посев живого прогона слайса LC (предложения консультантов в общий пакет): временный
 * владелец платформы со свежим сеансом и вторым фактором, временная страна XK с пакетом
 * и две организации в Books (источник `lclive`) со ссылками входа консультантов.
 * Уборка — `scripts/lc-live-clean.ts` плюс `books/scripts/purge-tenant.ts`.
 */
import { prisma } from "@/lib/prisma";
import { randomBytes } from "node:crypto";
import { booksAdminCall } from "@/lib/books/admin";

const TAG = "lclive";

async function main() {
  const owner = await prisma.user.create({ data: { username: `${TAG}_owner`, name: "LC live owner", role: "OWNER", preferredLocale: "ru" } });
  await prisma.staffMfa.create({ data: { userId: owner.id, secretEnc: "x:x:x", confirmedAt: new Date() } });
  const token = randomBytes(24).toString("hex");
  const now = new Date();
  await prisma.session.create({ data: { sessionToken: token, userId: owner.id, expires: new Date(now.getTime() + 86_400_000), createdAt: now, mfaAt: now } });
  const pack = await booksAdminCall("PUT", "/admin/country-packs/XK/vat_rates", { text: "18\n8", currency: "EUR", source: "https://atk-ks.org/", by: "lclive" });
  const k = await booksAdminCall("POST", "/admin/platform-keys", { name: TAG, source: TAG });
  const key = String(k.body.key);
  const base = process.env.BOOKS_API_URL!.replace(/\/$/, "");
  const call = (m: string, p: string, body: unknown) => fetch(`${base}${p}`, { method: m, headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body) }).then((x) => x.json());
  const t1 = (await call("POST", "/v1/tenants", { externalId: "c1", name: "LC live лавка", country: "XK", baseCurrency: "EUR", locale: "ru" })).tenant?.id;
  const t2 = (await call("POST", "/v1/tenants", { externalId: "c2", name: "LC live кафе", country: "XK", baseCurrency: "EUR", locale: "ru" })).tenant?.id;
  const link = async (t: string, ref: string, name: string) => (await call("POST", `/v1/tenants/${t}/panel-links`, { userRef: ref, userName: name, role: "VIEW", advisor: true, locale: "ru" })).path;
  console.log(JSON.stringify({ token, pack: pack.status, t1, t2, ivan: await link(t1, `${TAG}_ivan`, "Иван Консультант"), olga: await link(t2, `${TAG}_olga`, "Ольга Налог") }));
}
main().finally(() => prisma.$disconnect());
