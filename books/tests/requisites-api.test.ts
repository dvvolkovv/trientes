import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "r".repeat(48);
const app = buildApp({ db, adminKey: ADMIN });
let pk: string, tk: string, tid: string;

beforeAll(async () => {
  await purgeTenants(db, { source: "req-test" });
  pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "t", source: "req-test" } })).json().key;
  tid = (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId: "r1", name: "Café", country: "AT", baseCurrency: "EUR" } })).json().tenant.id;
  tk = (await app.inject({ method: "POST", url: `/v1/tenants/${tid}/keys`, headers: { authorization: `Bearer ${pk}` }, payload: { name: "k" } })).json().key;
});
afterAll(async () => { await purgeTenants(db, { source: "req-test" }); await app.close(); await db.$disconnect(); });

const put = (key: string, payload: object, tenant?: string) =>
  app.inject({ method: "PUT", url: "/v1/me/requisites", headers: { authorization: `Bearer ${key}`, ...(tenant ? { "x-books-tenant": tenant } : {}) }, payload });

describe("реквизиты с Trientes", () => {
  it("источник заполняет, своя правка организации сильнее", async () => {
    const a = (await put(pk, { legalName: "Café GmbH", taxNumber: "ATU1", city: "Wien" }, tid)).json();
    expect(a.from_source).toEqual(["legalName", "taxNumber", "city"]);
    const own = (await put(tk, { legalName: "Café GmbH", taxNumber: "ATU1", city: "Vienna" })).json();
    expect(own.from_source).toEqual(["legalName", "taxNumber"]);
    const b = (await put(pk, { legalName: "Café Neu GmbH", city: "Wien" }, tid)).json();
    expect(b.requisites).toMatchObject({ legalName: "Café Neu GmbH", taxNumber: "ATU1", city: "Vienna" });
    expect(b.changed).toEqual(["legalName"]);
    expect((await put(pk, { legalName: "see https://x.io" }, tid)).json().code).toBe("requisite_invalid");
  });
});
