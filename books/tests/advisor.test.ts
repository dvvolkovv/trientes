import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { unclosedMonths } from "../src/core/advisor.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "f".repeat(48);
const SRC = "advisor-test";
const app = buildApp({ db, adminKey: ADMIN, publicBase: "/books", sourceEntry: { [SRC]: "https://site.example/enter/{externalId}?lang={locale}" } });
let pk = "", a = "", b = "";

describe("незакрытые месяцы", () => {
  it("от первого до прошлого, закрытые пропускаются, текущий не считается", () => {
    const now = new Date("2027-01-15T00:00:00Z");
    expect(unclosedMonths("2026-10", new Set(["2026-11"]), now)).toEqual(["2026-10", "2026-12"]);
    expect(unclosedMonths("2027-01", new Set(), now)).toEqual([]);
    expect(unclosedMonths("2026-11", new Set(["2026-11", "2026-12"]), now)).toEqual([]);
  });
});

beforeAll(async () => {
  await purgeTenants(db, { source: SRC });
  pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "t", source: SRC } })).json().key;
  const mk = async (ext: string, name: string) => (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId: ext, name, country: "AT", baseCurrency: "EUR", profiles: ["trade"], locale: "ru" } })).json().tenant.id as string;
  a = await mk("c1", "Лавка"); b = await mk("c2", "Кафе");
});
afterAll(async () => { await purgeTenants(db, { source: SRC }); await app.close(); await db.$disconnect(); });

async function enter(tenantId: string, userRef: string, advisor: boolean, role: "VIEW" | "EDIT" = "EDIT") {
  const r = await app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/panel-links`, headers: { authorization: `Bearer ${pk}` }, payload: { userRef, userName: userRef, role, advisor, locale: "ru" } });
  expect(r.statusCode).toBe(201);
  return String((await app.inject({ url: r.json().path.replace(/^\/books/, "") })).headers["set-cookie"]).split(";")[0];
}
const clients = (ref: string) => app.inject({ url: `/v1/advisors/${ref}/clients?locale=ru`, headers: { authorization: `Bearer ${pk}` } });

describe("клиенты консультанта", () => {
  it("видны организации, где человек входил консультантом и не закрыт", async () => {
    const ca = await enter(a, "ivan", true);
    await enter(b, "ivan", true, "VIEW");
    await enter(a, "boss", false);

    const list = (await clients("ivan")).json().clients as { external_id: string; role: string; open_months: string[]; vat: { kind: string } }[];
    expect(list.map((c) => c.external_id).sort()).toEqual(["c1", "c2"]);
    expect(list.find((c) => c.external_id === "c2")!.role).toBe("VIEW");
    expect(list[0].vat.kind).toMatch(/^(month|quarter|year)$/);
    expect((await clients("boss")).json().clients).toEqual([]);

    // Панель: список с переходом через источник, текущая организация — «вы здесь».
    const page = await app.inject({ url: "/panel/clients", headers: { cookie: ca } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("Мои клиенты");
    expect(page.body).toContain("https://site.example/enter/c2?lang=ru");
    expect(page.body).toContain("Вы здесь");
    const home = await app.inject({ url: "/panel/", headers: { cookie: ca } });
    expect(home.body).toContain('/books/panel/clients"');

    // Не консультанту — ни пункта меню, ни страницы.
    const cboss = await enter(a, "boss", false);
    expect((await app.inject({ url: "/panel/", headers: { cookie: cboss } })).body).not.toContain('/books/panel/clients"');
    expect((await app.inject({ url: "/panel/clients", headers: { cookie: cboss } })).statusCode).toBe(404);

    // Закрыла организация — клиент пропал тем же чтением.
    await db.panelUser.updateMany({ where: { tenantId: b, userRef: "ivan" }, data: { blockedAt: new Date(), blockReason: "ушёл" } });
    expect((await clients("ivan")).json().clients.map((c: { external_id: string }) => c.external_id)).toEqual(["c1"]);

    // Чужой источник о нём не знает.
    const pk2 = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "t2", source: `${SRC}-other` } })).json().key;
    expect((await app.inject({ url: "/v1/advisors/ivan/clients", headers: { authorization: `Bearer ${pk2}` } })).json().clients).toEqual([]);
    await db.apiKey.deleteMany({ where: { source: `${SRC}-other` } });
  });
});
