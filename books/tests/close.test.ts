import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { Dec } from "../src/core/money.js";
import { cashFlowByAccount, flowSectionOf, monthBounds, monthsDesc, openItemsOf, prevMonth } from "../src/core/close-rules.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "e".repeat(48);
const app = buildApp({ db, adminKey: ADMIN, publicBase: "/books" });
let h: Record<string, string>;
let pk = "", tenantId = "";
const call = (method: string, path: string, payload?: unknown) =>
  app.inject({ method: method as "GET", url: path, headers: h, payload: payload as object });

describe("правила закрытия и движения денег", () => {
  it("месяцы", () => {
    expect(monthBounds("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(prevMonth("2027-01")).toBe("2026-12");
    expect(monthsDesc("2026-10", "2027-01")).toEqual(["2027-01", "2026-12", "2026-11", "2026-10"]);
    expect(monthsDesc("2027-02", "2027-01")).toEqual([]);
  });
  it("открытые пункты — только непустые, порядком реестра", () => {
    expect(openItemsOf([
      { key: "crypto_due", count: 1, amount: "5" },
      { key: "open_shifts", count: 0, amount: null },
      { key: "bank_open", count: 2, amount: null },
    ]).map((i) => i.key)).toEqual(["bank_open", "crypto_due"]);
  });
  it("разделы и деление движения по счетам той стороны, что не деньги", () => {
    expect(flowSectionOf("fixed_assets")).toBe("investing");
    expect(flowSectionOf("loans")).toBe("financing");
    expect(flowSectionOf("opening")).toBe("opening");
    expect(flowSectionOf("sales")).toBe("operating");
    expect(flowSectionOf(null)).toBe("operating");
    const money = new Set(["bank", "cash"]);
    const L = (accountId: string, side: "D" | "C", v: string) => ({ accountId, side, baseAmount: new Dec(v) });
    const r = cashFlowByAccount([
      { lines: [L("bank", "D", "120"), L("sales", "C", "100"), L("vat", "C", "20")] },
      { lines: [L("fa", "D", "500"), L("bank", "C", "500")] },
      { lines: [L("cash", "D", "50"), L("bank", "C", "50")] },
      { lines: [L("recv", "D", "10"), L("sales", "C", "10")] },
    ], (id) => money.has(id));
    expect(r.internal).toBe(1);
    expect(Object.fromEntries([...r.byAccount].map(([k, v]) => [k, v.toString()]))).toEqual({ sales: "100", vat: "20", fa: "-500" });
  });
});

beforeAll(async () => {
  await purgeTenants(db, { source: "close-test" });
  pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "t", source: "close-test" } })).json().key;
  tenantId = (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId: "k1", name: "Лавка", country: "AT", baseCurrency: "EUR", profiles: ["trade"], locale: "ru" } })).json().tenant.id;
  const k = (await app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/keys`, headers: { authorization: `Bearer ${pk}` }, payload: { name: "k" } })).json().key;
  h = { authorization: `Bearer ${k}` };
});
afterAll(async () => { await purgeTenants(db, { source: "close-test" }); await app.close(); await db.$disconnect(); });

describe("движение денег и закрытие месяца по API", () => {
  let bank = "", cash = "";
  const entry = (date: string, lines: object[]) => call("POST", "/v1/entries", { date, lines });
  it("отчёт прямым методом сходится с остатками денег", async () => {
    bank = (await call("POST", "/v1/money-accounts", { kind: "BANK", name: "Банк", unit: "EUR" })).json().money_account.id;
    cash = (await call("POST", "/v1/money-accounts", { kind: "CASH", name: "Касса", unit: "EUR" })).json().money_account.id;
    for (const [d, l] of [
      ["2026-10-31", [{ moneyAccount: bank, side: "D", amount: "1000" }, { accountKey: "opening", side: "C", amount: "1000" }]],
      ["2026-11-03", [{ moneyAccount: bank, side: "D", amount: "120" }, { accountKey: "sales", side: "C", amount: "100" }, { accountKey: "vat_output", side: "C", amount: "20" }]],
      ["2026-11-05", [{ accountKey: "fixed_assets", side: "D", amount: "500" }, { moneyAccount: bank, side: "C", amount: "500" }]],
      ["2026-11-07", [{ moneyAccount: bank, side: "D", amount: "300" }, { accountKey: "loans", side: "C", amount: "300" }]],
      ["2026-11-09", [{ moneyAccount: cash, side: "D", amount: "50" }, { moneyAccount: bank, side: "C", amount: "50" }]],
      ["2026-11-11", [{ accountKey: "receivables", side: "D", amount: "10" }, { accountKey: "sales", side: "C", amount: "10" }]],
    ] as const) expect((await entry(d, l as unknown as object[])).statusCode).toBe(201);
    const r = (await call("GET", "/v1/reports/cash-flow?from=2026-11-01&to=2026-11-30")).json();
    expect(r).toMatchObject({ opening: "1000", closing: "920", net: "-80", internal_entries: 1 });
    const by = Object.fromEntries(r.sections.map((s: { section: string; total: string }) => [s.section, s.total]));
    expect(by).toEqual({ operating: "120", investing: "-500", financing: "300" });
    const oct = (await call("GET", "/v1/reports/cash-flow?from=2026-10-01&to=2026-10-31")).json();
    expect(oct.sections.map((s: { section: string }) => s.section)).toEqual(["opening"]);
    expect((await call("GET", "/v1/reports/cash-flow?from=2026-11-30&to=2026-11-01")).json().code).toBe("period_invalid");
  });

  it("лист проверки держит закрытие, «всё равно» записывает открытые пункты", async () => {
    const cp = (await call("POST", "/v1/counterparties", { kind: "CUSTOMER", name: "Ромашка" })).json().counterparty.id;
    const draft = (await call("POST", "/v1/invoices", { kind: "SALE", counterparty: cp, date: "2026-11-20", dueDate: "2026-11-30", lines: [{ description: "Чай", qty: "1", price: "10", taxPercent: "20" }], by: "Анна" })).json().invoice.id;
    const cl = (await call("GET", "/v1/periods/2026-11/checklist")).json();
    expect(cl.open).toEqual(["draft_invoices"]);
    const denied = await call("POST", "/v1/periods/2026-11/close", {});
    expect(denied.statusCode).toBe(409);
    expect(denied.json()).toMatchObject({ code: "checklist_open", open_items: [{ key: "draft_invoices", count: 1 }] });
    expect((await call("POST", "/v1/periods/2099-01/close", {})).json().code).toBe("month_not_over");
    const ok = await call("POST", "/v1/periods/2026-11/close", { force: true, by: "Анна" });
    expect(ok.json()).toMatchObject({ ok: true, open_items: [{ key: "draft_invoices" }] });
    expect((await call("POST", "/v1/periods/2026-11/close", { force: true })).json().code).toBe("already_closed");
    const list = (await call("GET", "/v1/periods")).json().periods;
    expect(list[0]).toMatchObject({ month: "2026-11", closed: true, closed_by: "Анна", open_items: [{ key: "draft_invoices" }] });
    expect((await entry("2026-11-15", [{ moneyAccount: bank, side: "D", amount: "1" }, { accountKey: "sales", side: "C", amount: "1" }])).json().code).toBe("period_closed");
    expect((await call("POST", "/v1/periods/2026-11/reopen", { reason: "ok" })).json().code).toBe("reason_required");
    expect((await call("POST", "/v1/periods/2026-11/reopen", { reason: "забыли счёт" })).json().ok).toBe(true);
    expect((await call("POST", "/v1/periods/2026-11/reopen", { reason: "ещё раз" })).json().code).toBe("not_closed");
    expect((await call("DELETE", `/v1/invoices/${draft}`, { by: "Анна" })).statusCode).toBe(200);
    expect((await call("GET", "/v1/periods/2026-11/checklist")).json().open).toEqual([]);
    expect((await call("POST", "/v1/periods/2026-11/close", {})).json().ok).toBe(true);
    expect((await call("GET", "/v1/periods")).json().periods[0].open_items).toEqual([]);
    expect((await call("POST", "/v1/periods/2026-11/reopen", { reason: "для панели" })).json().ok).toBe(true);
  });

  it("панель: закрытие с листом, движение денег, смотрящему без кнопок", async () => {
    const enter = async (role: "VIEW" | "EDIT") => {
      const p = (await app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/panel-links`, headers: { authorization: `Bearer ${pk}` }, payload: { userRef: `u-${role}`, userName: role === "EDIT" ? "Анна" : "Борис", role, locale: "ru" } })).json().path.replace(/^\/books/, "");
      return String((await app.inject({ method: "GET", url: p })).headers["set-cookie"]).split(";")[0];
    };
    const ed = await enter("EDIT");
    const vw = await enter("VIEW");
    const page = await app.inject({ method: "GET", url: "/panel/periods?m=2026-11", headers: { cookie: ed } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("Открытого ничего не осталось");
    expect(page.body).toContain("Закрыть 2026-11");
    const csrf = /name="csrf" value="([a-f0-9]+)"/.exec(page.body)![1];
    const bad = await app.inject({ method: "POST", url: "/panel/periods/2026-11/close", headers: { cookie: ed, "content-type": "application/x-www-form-urlencoded" }, payload: "csrf=x" });
    expect(bad.headers.location).toContain("e=csrf");
    const done = await app.inject({ method: "POST", url: "/panel/periods/2026-11/close", headers: { cookie: ed, "content-type": "application/x-www-form-urlencoded" }, payload: `csrf=${csrf}` });
    expect(done.headers.location).toBe("/books/panel/periods?m=2026-11&closed=2026-11");
    const after = await app.inject({ method: "GET", url: "/panel/periods?m=2026-11&closed=2026-11", headers: { cookie: ed } });
    expect(after.body).toContain("Месяц 2026-11 закрыт");
    expect(after.body).toContain("Анна");
    const view = await app.inject({ method: "GET", url: "/panel/periods?m=2026-11", headers: { cookie: vw } });
    expect(view.body).not.toContain("periods/2026-11/reopen");
    const cf = await app.inject({ method: "GET", url: "/panel/reports/cash-flow?from=2026-11-01&to=2026-11-30", headers: { cookie: vw } });
    expect(cf.statusCode).toBe(200);
    expect(cf.body).toContain("Инвестиционная деятельность");
    expect(cf.body).toContain("Переводы между своими денежными счетами");
  });
});
