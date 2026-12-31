import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";

// Только отдельная тестовая база сервиса: рабочую не трогаем никогда.
const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "a".repeat(48);
const app = buildApp({ db, adminKey: ADMIN });
const admin = { authorization: `Bearer ${ADMIN}` };

async function wipe() {
  await db.auditEvent.deleteMany();
  await db.apiKey.deleteMany();
  await purgeTenants(db, {});
  await db.plan.deleteMany({ where: { key: { not: "free" } } });
}

beforeAll(wipe);
afterAll(async () => { await wipe(); await app.close(); await db.$disconnect(); });

async function platformKey(source: string) {
  const r = await app.inject({ method: "POST", url: "/admin/platform-keys", headers: admin, payload: { name: "t", source } });
  expect(r.statusCode).toBe(201);
  return r.json().key as string;
}

describe("каркас сервиса", () => {
  it("здоровье без ключа", async () => {
    const r = await app.inject({ url: "/health" });
    expect(r.json()).toEqual({ ok: true, service: "trientes-books" });
  });

  it("админка закрыта без ключа", async () => {
    expect((await app.inject({ url: "/admin/tenants" })).statusCode).toBe(401);
    expect((await app.inject({ url: "/admin/tenants", headers: { authorization: "Bearer nope" } })).json().code).toBe("admin_only");
  });

  it("платформа заводит организацию идемпотентно и видит только свой источник", async () => {
    const pk = await platformKey("trientes");
    const other = await platformKey("acme");
    const h = { authorization: `Bearer ${pk}` };
    const body = { externalId: "company-1", name: "Лавка", country: "at", baseCurrency: "eur", profiles: ["trade", "finance"] };
    const a = await app.inject({ method: "POST", url: "/v1/tenants", headers: h, payload: body });
    expect(a.statusCode).toBe(201);
    const t = a.json().tenant;
    expect(t).toMatchObject({ country: "AT", base_currency: "EUR", plan: "free", source: "trientes" });
    expect(t.modules).toEqual(expect.arrayContaining(["ledger", "crypto", "custody", "inventory"]));
    const b = await app.inject({ method: "POST", url: "/v1/tenants", headers: h, payload: body });
    expect(b.statusCode).toBe(200);
    expect(b.json()).toMatchObject({ created: false, tenant: { id: t.id } });
    // Чужой источник не видит организацию.
    const c = await app.inject({ url: `/v1/tenants/${t.id}`, headers: { authorization: `Bearer ${other}` } });
    expect(c.statusCode).toBe(404);
    // Гонка: десять одновременных заведений дают одну строку.
    const race = await Promise.all(
      Array.from({ length: 10 }, () =>
        app.inject({ method: "POST", url: "/v1/tenants", headers: h, payload: { externalId: "company-race", name: "R" } })),
    );
    expect(race.every((r) => r.statusCode < 300)).toBe(true);
    expect(await db.tenant.count({ where: { externalId: "company-race" } })).toBe(1);
  });

  it("ключ организации: только своя организация, отзыв действует сразу", async () => {
    const pk = await platformKey("trientes");
    const h = { authorization: `Bearer ${pk}` };
    const t = (await app.inject({ method: "POST", url: "/v1/tenants", headers: h, payload: { externalId: "c2", name: "Студия" } })).json().tenant;
    const k = await app.inject({ method: "POST", url: `/v1/tenants/${t.id}/keys`, headers: h, payload: { name: "кабинет" } });
    expect(k.statusCode).toBe(201);
    const tk = { authorization: `Bearer ${k.json().key}` };
    expect((await app.inject({ url: "/v1/me", headers: tk })).json().tenant.id).toBe(t.id);
    // Ключ организации не годится для платформенной двери, и наоборот.
    expect((await app.inject({ method: "POST", url: "/v1/tenants", headers: tk, payload: { externalId: "x", name: "x" } })).json().code).toBe("wrong_scope");
    expect((await app.inject({ url: "/v1/me", headers: h })).json().code).toBe("wrong_scope");
    // Настройки.
    const s = await app.inject({ method: "PATCH", url: "/v1/me/settings", headers: tk, payload: { country: "de", profiles: ["services"] } });
    expect(s.json().tenant).toMatchObject({ country: "DE", profiles: ["services"] });
    expect((await app.inject({ method: "PATCH", url: "/v1/me/settings", headers: tk, payload: { baseCurrency: "euro" } })).json().code).toBe("currency_invalid");
    // Отзыв.
    const rv = await app.inject({ method: "POST", url: `/admin/keys/${k.json().key_id}/revoke`, headers: admin, payload: { reason: "проверка" } });
    expect(rv.statusCode).toBe(200);
    expect((await app.inject({ url: "/v1/me", headers: tk })).json().code).toBe("key_revoked");
    expect(await db.apiKey.findUnique({ where: { id: k.json().key_id } }).then((r) => r!.hash)).not.toContain(k.json().key);
  });

  it("приостановка закрывает организации её дверь, возврат открывает", async () => {
    const pk = await platformKey("trientes");
    const h = { authorization: `Bearer ${pk}` };
    const t = (await app.inject({ method: "POST", url: "/v1/tenants", headers: h, payload: { externalId: "c3", name: "Ф" } })).json().tenant;
    const tk = { authorization: `Bearer ${(await app.inject({ method: "POST", url: `/v1/tenants/${t.id}/keys`, headers: h, payload: { name: "k" } })).json().key}` };
    expect((await app.inject({ method: "POST", url: `/admin/tenants/${t.id}/suspend`, headers: admin, payload: { reason: "x" } })).json().code).toBe("reason_required");
    expect((await app.inject({ method: "POST", url: `/admin/tenants/${t.id}/suspend`, headers: admin, payload: { reason: "неоплата" } })).statusCode).toBe(200);
    expect((await app.inject({ url: "/v1/me", headers: tk })).json().code).toBe("tenant_suspended");
    expect((await app.inject({ method: "POST", url: `/admin/tenants/${t.id}/resume`, headers: admin, payload: { reason: "оплачено" } })).statusCode).toBe(200);
    expect((await app.inject({ url: "/v1/me", headers: tk })).statusCode).toBe(200);
  });

  it("тарифы: заводятся админкой, неизвестный не назначается", async () => {
    const pk = await platformKey("trientes");
    const h = { authorization: `Bearer ${pk}` };
    const bad = await app.inject({ method: "POST", url: "/v1/tenants", headers: h, payload: { externalId: "c4", name: "Ф", planKey: "gold" } });
    expect(bad.json().code).toBe("plan_unknown");
    const p = await app.inject({ method: "PUT", url: "/admin/plans", headers: admin, payload: { key: "pro", name: "Pro", limits: { users: 10, documentsPerMonth: 5000, countries: 3, features: ["crypto"] } } });
    expect(p.statusCode).toBe(200);
    const t = (await app.inject({ method: "POST", url: "/v1/tenants", headers: h, payload: { externalId: "c4", name: "Ф" } })).json().tenant;
    const u = await app.inject({ method: "PUT", url: `/admin/tenants/${t.id}/plan`, headers: admin, payload: { planKey: "pro" } });
    expect(u.json().tenant.plan).toBe("pro");
    const actions = (await db.auditEvent.findMany({ where: { tenantId: t.id } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["TENANT_CREATED", "TENANT_PLAN_SET"]));
  });

  it("неизвестный адрес и негодное тело — коды, а не страница", async () => {
    expect((await app.inject({ url: "/nope" })).json().code).toBe("no_route");
    const pk = await platformKey("trientes");
    const r = await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}`, "content-type": "application/json" }, payload: "{bad" });
    expect(r.json()).toMatchObject({ ok: false });
    expect(r.statusCode).toBe(400);
  });
});
