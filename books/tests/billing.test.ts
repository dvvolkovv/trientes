import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { GRACE_DAYS, billingState, extendPaid, nextPeriod } from "../src/billing.js";

const D = (s: string) => new Date(s);
const paid = { price: { toString: () => "29" } };
const free = { price: null };

describe("состояние подписки", () => {
  const base = { planSince: D("2027-01-01T00:00:00Z"), trialEndsAt: null, paidUntil: null };
  it("бесплатный тариф — free, что бы ни было в штампах", () => {
    expect(billingState(free, base, D("2030-01-01")).state).toBe("free");
    expect(billingState({ price: { toString: () => "0" } }, base, D("2030-01-01")).state).toBe("free");
  });
  it("пробный → отсрочка от его конца → только чтение", () => {
    const t = { ...base, trialEndsAt: D("2027-01-15T00:00:00Z") };
    expect(billingState(paid, t, D("2027-01-10")).state).toBe("trial");
    expect(billingState(paid, t, D("2027-01-20"))).toEqual({ state: "due", until: "2027-01-28" });
    expect(billingState(paid, t, D(`2027-01-${15 + GRACE_DAYS}T00:00:01Z`)).state).toBe("lapsed");
  });
  it("оплаченный день оплачен целиком", () => {
    const t = { ...base, paidUntil: D("2027-01-31") };
    expect(billingState(paid, t, D("2027-01-31T23:59:59Z"))).toEqual({ state: "paid", until: "2027-01-31" });
    expect(billingState(paid, t, D("2027-02-01T00:00:00Z")).state).toBe("due");
  });
  it("новый платный тариф без пробного получает отсрочку от перехода", () => {
    expect(billingState(paid, base, D("2027-01-05")).state).toBe("due");
    expect(billingState(paid, base, D("2027-01-16")).state).toBe("lapsed");
  });
  it("период: месяц с конца месяца, год, продолжение оплаченного", () => {
    expect(nextPeriod("MONTH", null, D("2027-01-31T10:00:00Z"))).toEqual({ from: "2027-01-31", to: "2027-02-27" });
    expect(nextPeriod("MONTH", null, D("2027-12-05"))).toEqual({ from: "2027-12-05", to: "2028-01-04" });
    expect(nextPeriod("YEAR", null, D("2028-02-29"))).toEqual({ from: "2028-02-29", to: "2029-02-27" });
    // Оплачено вперёд — следующий со дня после; оплаченное давно кончилось — с сегодня.
    expect(nextPeriod("MONTH", D("2027-03-10"), D("2027-03-01")).from).toBe("2027-03-11");
    expect(nextPeriod("MONTH", D("2026-05-10"), D("2027-03-01")).from).toBe("2027-03-01");
    // Идёт пробный до 15-го — счёт с 15-го, а не с сегодня.
    expect(nextPeriod("MONTH", null, D("2027-01-01"), D("2027-01-15T06:00:00Z")).from).toBe("2027-01-15");
    expect(extendPaid(D("2027-05-01"), D("2027-04-01")).toISOString().slice(0, 10)).toBe("2027-05-01");
  });
});

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "b".repeat(48);
const app = buildApp({ db, adminKey: ADMIN });
const admin = { authorization: `Bearer ${ADMIN}` };
const SRC = "kobill";

async function wipe() {
  await purgeTenants(db, { source: SRC });
  await db.apiKey.deleteMany({ where: { source: SRC } });
  await db.plan.deleteMany({ where: { key: { in: ["ko_pro", "ko_tiny"] } } });
}
beforeAll(wipe);
afterAll(async () => { await wipe(); await app.close(); await db.$disconnect(); });

describe("админка продаж по API", () => {
  it("тариф с ценой, пробный период, счёт, оплата, только чтение после отсрочки", async () => {
    const pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: admin, payload: { name: "t", source: SRC } })).json().key;
    const ph = { authorization: `Bearer ${pk}` };
    const tenant = (await app.inject({ method: "POST", url: "/v1/tenants", headers: ph, payload: { externalId: "c1", name: "Лавка", baseCurrency: "EUR" } })).json().tenant;

    const bad = await app.inject({ method: "PUT", url: "/admin/plans", headers: admin, payload: { key: "ko_pro", name: "Pro", price: "9,999", limits: { users: 2, documentsPerMonth: null, countries: null, features: [] } } });
    expect(bad.json().code).toBe("price_invalid");
    expect((await app.inject({ method: "PUT", url: "/admin/plans", headers: admin, payload: { key: "free", name: "Free", price: "5", limits: { users: null, documentsPerMonth: null, countries: null, features: [] } } })).json().code).toBe("free_plan_paid");
    const plan = await app.inject({ method: "PUT", url: "/admin/plans", headers: admin, payload: { key: "ko_pro", name: "Pro", price: "29,50", currency: "eur", period: "MONTH", trialDays: 14, limits: { users: 2, documentsPerMonth: null, countries: null, features: [] } } });
    expect(plan.json().plan).toMatchObject({ price: "29.50", currency: "EUR", trial_days: 14, paid: true });

    // Бесплатному счёт не выставляется.
    expect((await app.inject({ method: "POST", url: `/admin/tenants/${tenant.id}/billing-invoices`, headers: admin, payload: {} })).json().code).toBe("plan_free");

    const sw = (await app.inject({ method: "PUT", url: `/admin/tenants/${tenant.id}/plan`, headers: admin, payload: { planKey: "ko_pro" } })).json();
    expect(sw.billing.state).toBe("trial");
    // Пробный один раз: уход на бесплатный и возврат нового не даёт.
    await app.inject({ method: "PUT", url: `/admin/tenants/${tenant.id}/plan`, headers: admin, payload: { planKey: "free" } });
    const back = (await app.inject({ method: "PUT", url: `/admin/tenants/${tenant.id}/plan`, headers: admin, payload: { planKey: "ko_pro" } })).json();
    expect(back.billing.trial_ends_at).toBe(sw.billing.trial_ends_at);

    const inv = await app.inject({ method: "POST", url: `/admin/tenants/${tenant.id}/billing-invoices`, headers: admin, payload: { by: "@owner" } });
    expect(inv.statusCode).toBe(201);
    expect(inv.json().invoice).toMatchObject({ amount: "29.50", currency: "EUR", status: "ISSUED" });
    expect((await app.inject({ method: "POST", url: `/admin/tenants/${tenant.id}/billing-invoices`, headers: admin, payload: {} })).json().code).toBe("invoice_open");
    const id = inv.json().invoice.id;
    expect((await app.inject({ method: "POST", url: `/admin/billing-invoices/${id}/pay`, headers: admin, payload: { ref: "x" } })).json().code).toBe("ref_required");
    const pay = (await app.inject({ method: "POST", url: `/admin/billing-invoices/${id}/pay`, headers: admin, payload: { ref: "SEPA-77", by: "@owner" } })).json();
    expect(pay.invoice).toMatchObject({ status: "PAID", paid_ref: "SEPA-77" });
    expect((await app.inject({ method: "POST", url: `/admin/billing-invoices/${id}/pay`, headers: admin, payload: { ref: "SEPA-77" } })).json().code).toBe("not_open");
    expect((await app.inject({ method: "POST", url: `/admin/billing-invoices/${id}/void`, headers: admin, payload: { reason: "ошибка" } })).json().code).toBe("not_open");

    const card = (await app.inject({ url: `/admin/tenants/${tenant.id}`, headers: admin })).json();
    expect(card.billing.paid_until).toBe(inv.json().invoice.period_to);
    expect(card.events.map((e: { action: string }) => e.action)).toEqual(expect.arrayContaining(["BILLING_INVOICE_PAID", "TENANT_PLAN_SET"]));

    // Отсрочка кончилась: проводки не принимаются, чтение работает.
    await db.tenant.update({ where: { id: tenant.id }, data: { trialEndsAt: D("2020-01-01"), paidUntil: D("2020-01-31"), planSince: D("2020-01-01") } });
    const th = { ...ph, "x-books-tenant": tenant.id };
    const post = await app.inject({ method: "POST", url: "/v1/entries", headers: th, payload: { date: "2026-12-01", memo: "x", lines: [{ account: "41", side: "D", amount: "1" }, { account: "22", side: "C", amount: "1" }] } });
    expect(post.json().code).toBe("subscription_lapsed");
    expect((await app.inject({ url: "/v1/reports/trial-balance?from=2020-01-01&to=2099-12-31", headers: th })).statusCode).toBe(200);
    const list = (await app.inject({ url: "/admin/tenants", headers: admin })).json().tenants.find((x: { id: string }) => x.id === tenant.id);
    expect(list.billing.state).toBe("lapsed");

    // Предел пользователей: место занимает вошедший (KQ); третий новый человек не входит,
    // вошедший прежде — входит.
    await db.tenant.update({ where: { id: tenant.id }, data: { paidUntil: D("2099-01-01") } });
    const link = (ref: string) => app.inject({ method: "POST", url: `/v1/tenants/${tenant.id}/panel-links`, headers: ph, payload: { userRef: ref, userName: ref, role: "VIEW" } });
    const enter = async (ref: string) => {
      const r = await link(ref);
      if (r.statusCode === 201) await app.inject({ url: r.json().path.replace(/^\/books/, "") });
      return r;
    };
    expect((await enter("u1")).statusCode).toBe(201);
    expect((await enter("u2")).statusCode).toBe(201);
    expect((await link("u3")).json().code).toBe("users_limit");
    expect((await link("u1")).statusCode).toBe(201);
    expect((await app.inject({ url: `/admin/tenants/${tenant.id}`, headers: admin })).json().usage.users).toBe(2);
  });
});
