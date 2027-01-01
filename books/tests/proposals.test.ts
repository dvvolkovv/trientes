import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { valueHash } from "../src/country/proposals.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "e".repeat(48);
const SRC = "proposal-test";
const C = "CY";
const app = buildApp({ db, adminKey: ADMIN, publicBase: "/books" });
const admin = { authorization: `Bearer ${ADMIN}` };
let pk = "", a = "", b = "";

async function clean() {
  await db.countryProposal.deleteMany({ where: { country: C } });
  await db.countryPack.deleteMany({ where: { country: C } });
  await purgeTenants(db, { source: SRC });
}

beforeAll(async () => {
  await clean();
  pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: admin, payload: { name: "t", source: SRC } })).json().key;
  const mk = async (ext: string) => (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId: ext, name: ext, country: C, baseCurrency: "EUR", profiles: ["trade"], locale: "ru" } })).json().tenant.id as string;
  a = await mk("p1"); b = await mk("p2");
  const r = await app.inject({ method: "PUT", url: `/admin/country-packs/${C}/vat_rates`, headers: admin, payload: { text: "19\n9", currency: "EUR", by: "seed" } });
  expect(r.statusCode).toBe(200);
});
afterAll(async () => { await clean(); await app.close(); await db.$disconnect(); });

async function enter(tenantId: string, userRef: string, advisor: boolean, role: "VIEW" | "EDIT" = "VIEW") {
  const r = await app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/panel-links`, headers: { authorization: `Bearer ${pk}` }, payload: { userRef, userName: userRef, role, advisor, locale: "ru" } });
  expect(r.statusCode).toBe(201);
  return String((await app.inject({ url: r.json().path.replace(/^\/books/, "") })).headers["set-cookie"]).split(";")[0];
}
async function post(cookie: string, path: string, fields: Record<string, string>) {
  const pg = await app.inject({ url: "/panel/country", headers: { cookie } });
  const csrf = /name="csrf" value="([^"]+)"/.exec(pg.body)?.[1] ?? "none";
  const r = await app.inject({ method: "POST", url: path, headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, payload: new URLSearchParams({ csrf, ...fields }).toString() });
  return String(r.headers.location);
}

describe("отпечаток значения", () => {
  it("не зависит от порядка ключей", () => {
    expect(valueHash([{ rate: 19, from: "2026-01-01" }])).toBe(valueHash([{ from: "2026-01-01", rate: 19 }]));
    expect(valueHash([{ rate: 19 }])).not.toBe(valueHash([{ rate: 20 }]));
  });
});

describe("предложения консультантов в общий пакет", () => {
  it("предложить, слить похожее, подтвердить, отклонить и принять", async () => {
    const ivan = await enter(a, "ivan", true);
    const olga = await enter(b, "olga", true);
    const boss = await enter(a, "boss", false, "EDIT");

    // Не консультанту двери нет и формы нет.
    expect((await app.inject({ url: "/panel/country", headers: { cookie: boss } })).body).not.toContain("/propose");
    expect(await post(boss, "/panel/country/vat_rates/propose", { v: "20", source: "https://x.example/a" })).toContain("e=not_advisor");

    // Консультант с ролью просмотра — может предлагать.
    expect((await app.inject({ url: "/panel/country", headers: { cookie: ivan } })).body).toContain("/propose");
    expect(await post(ivan, "/panel/country/vat_rates/propose", { v: "19\n9" })).toContain("e=source_required");
    expect(await post(ivan, "/panel/country/vat_rates/propose", { v: "19\n9", source: "https://x.example/a" })).toContain("e=same_as_pack");
    expect(await post(ivan, "/panel/country/vat_rates/propose", { v: "19\n9", source: "http://x.example/a" })).toContain("e=source_invalid");
    expect(await post(ivan, "/panel/country/vat_rates/propose", { v: "19\n9\n3", source: "https://x.example/law", note: "с 2027 новая ставка" })).toContain("ok=pr_sent");
    expect(await post(ivan, "/panel/country/vat_rates/propose", { v: "19\n9\n3", source: "https://x.example/law" })).toContain("e=already_backed");

    // То же значение другим консультантом — подтверждение, а не вторая строка.
    expect(await post(olga, "/panel/country/vat_rates/propose", { v: "19\n9\n3", source: "https://y.example/law" })).toContain("ok=pr_merged");
    const rows = await db.countryProposal.findMany({ where: { country: C }, include: { supports: true } });
    expect(rows).toHaveLength(1);
    expect(rows[0].supports.map((s) => s.userRef)).toEqual(["olga"]);

    // Подтверждённое автор забрать не может, подтвердивший снимает своё.
    expect(await post(ivan, `/panel/proposals/${rows[0].id}/withdraw`, {})).toContain("e=has_supports");
    expect(await post(olga, `/panel/proposals/${rows[0].id}/withdraw`, {})).toContain("ok=pr_unconfirmed_ok");
    expect(await post(olga, `/panel/proposals/${rows[0].id}/confirm`, {})).toContain("ok=pr_confirmed");

    // Второе предложение — и его отклонение с причиной.
    expect(await post(olga, "/panel/country/retention_years/propose", { v: "8", source: "https://y.example/ret" })).toContain("ok=pr_sent");
    const list = (await app.inject({ url: `/admin/country-proposals?country=${C}`, headers: admin })).json();
    expect(list.proposals).toHaveLength(2);
    expect(list.pending_by_country[C]).toBe(2);
    const ret = list.proposals.find((p: { key: string }) => p.key === "retention_years");
    const vat = list.proposals.find((p: { key: string }) => p.key === "vat_rates");
    expect(vat.backers).toBe(2);
    expect((await app.inject({ method: "POST", url: `/admin/country-proposals/${ret.id}/decide`, headers: admin, payload: { accept: false, by: "@owner" } })).json().code).toBe("reason_required");
    expect((await app.inject({ method: "POST", url: `/admin/country-proposals/${ret.id}/decide`, headers: admin, payload: { accept: false, reason: "нет в законе", by: "@owner" } })).statusCode).toBe(200);
    expect((await app.inject({ url: "/panel/country", headers: { cookie: olga } })).body).toContain("Причина: нет в законе");

    // Принять — подсказка пакета заменена, подпись пакета снята, повтор невозможен.
    await app.inject({ method: "POST", url: `/admin/country-packs/${C}/verify`, headers: admin, payload: { verified_by: "Консультант ЦК", by: "@owner" } });
    expect((await app.inject({ method: "POST", url: `/admin/country-proposals/${vat.id}/decide`, headers: admin, payload: { accept: true, by: "@owner" } })).statusCode).toBe(200);
    const pack = await db.countryPack.findUnique({ where: { country: C } });
    expect((pack!.values as Record<string, { value: { rate: number }[]; source?: string }>).vat_rates.value.map((r) => r.rate)).toEqual([19, 9, 3]);
    expect((pack!.values as Record<string, { source?: string }>).vat_rates.source).toBe("https://x.example/law");
    expect(pack!.status).toBe("DRAFT");
    expect((await app.inject({ method: "POST", url: `/admin/country-proposals/${vat.id}/decide`, headers: admin, payload: { accept: true, by: "@owner" } })).json().code).toBe("not_pending");

    // Своё значение организации (KM) предложение не трогает.
    expect((await app.inject({ url: "/panel/country", headers: { cookie: ivan } })).body).toContain("Принято");
    // Решённое не держит отпечаток: то же значение можно предложить снова, если подсказку потом сменят.
    expect((await db.countryProposal.findUnique({ where: { id: vat.id } }))!.openKey).toBeNull();
  });
});
