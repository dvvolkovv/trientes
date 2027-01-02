import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { Dec } from "../src/core/money.js";
import { activeIn, baseGross, bracketTax, computeLine, type PayrollRates } from "../src/core/payroll-rules.js";
import { parseParam, paramDef } from "../src/country/params.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "d".repeat(48);
const app = buildApp({ db, adminKey: ADMIN });

const AT: PayrollRates = {
  siEmployee: 18.07, siEmployer: 21.065, ceiling: new Dec(7410), floor: new Dec("551.10"), taxMode: "brackets",
  brackets: [{ from: 0, rate: 0 }, { from: 13846, rate: 20 }, { from: 22491, rate: 30 }, { from: 37285, rate: 40 }, { from: 71960, rate: 48 }, { from: 107236, rate: 50 }, { from: 1000000, rate: 55 }],
  perYear: 14, currency: "EUR",
};

describe("правила зарплаты", () => {
  it("шкала налога по ступеням", () => {
    expect(bracketTax(new Dec(10000), AT.brackets!).toString()).toBe("0");
    expect(bracketTax(new Dec(20000), AT.brackets!).toString()).toBe("1230.8");
    expect(bracketTax(new Dec(30000), AT.brackets!).toString()).toBe("3981.7");
  });
  it("строка: взносы до потолка, налог с облагаемой ×12, ниже порога взносов работника нет", () => {
    const n = computeLine(new Dec(3000), AT, 2);
    expect(n.siEmployee.toString()).toBe("542.1");
    expect(n.siEmployer.toString()).toBe("631.95");
    // облагаемая 2457.90 × 12 = 29494.80: 1729 + 7003.80×0.3 = 3830.14 за год → 319.18 в месяц
    expect(n.tax.toString()).toBe("319.18");
    expect(n.net.toString()).toBe("2138.72");
    const big = computeLine(new Dec(10000), AT, 2);
    expect(big.siEmployee.toString()).toBe("1338.99");
    const mini = computeLine(new Dec(500), AT, 2);
    expect(mini.siEmployee.toString()).toBe("0");
    expect(computeLine(new Dec(3000), AT, 2, { tax: new Dec(100) }).net.toString()).toBe("2357.9");
    expect(computeLine(new Dec(3000), { ...AT, taxMode: "manual" }, 2).tax.toString()).toBe("0");
  });
  it("неполный месяц и почасовая", () => {
    const e = { payType: "MONTHLY" as const, grossMonthly: new Dec(3000), hourlyRate: null, startDate: "2026-11-16", endDate: null };
    expect(baseGross(e, "2026-11", null, 2).toString()).toBe("1500");
    expect(baseGross(e, "2026-12", null, 2).toString()).toBe("3000");
    expect(baseGross({ ...e, payType: "HOURLY", hourlyRate: new Dec("15.5") }, "2026-12", new Dec(10), 2).toString()).toBe("155");
    expect(activeIn("2026-11-16", "2026-11-30", "2026-12")).toBe(false);
  });
  it("разбор шкалы в правилах страны", () => {
    const def = paramDef("payroll_tax_brackets")!;
    expect(parseParam(def, "0 0\n13846 20")).toEqual({ ok: true, value: [{ from: 0, rate: 0 }, { from: 13846, rate: 20 }] });
    expect(parseParam(def, "100 20")).toMatchObject({ ok: false, code: "bracket_order" });
    expect(parseParam(def, "0 0\n10 x")).toMatchObject({ ok: false, code: "bracket_invalid", line: 2 });
  });
});

let h: Record<string, string> = {};
const call = (method: string, path: string, payload?: unknown) => app.inject({ method: method as "GET", url: path, headers: h, payload: payload as object });
async function wipe() { await purgeTenants(db, { source: "payroll-test" }); }
beforeAll(async () => {
  await wipe();
  const pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "t", source: "payroll-test" } })).json().key;
  const t = (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId: "p1", name: "Кафе", country: "LI", baseCurrency: "EUR", profiles: ["food"], locale: "ru" } })).json().tenant;
  const k = (await app.inject({ method: "POST", url: `/v1/tenants/${t.id}/keys`, headers: { authorization: `Bearer ${pk}` }, payload: { name: "k" } })).json().key;
  h = { authorization: `Bearer ${k}` };
  for (const [key, text] of [["payroll_si_employee", "18.07"], ["payroll_si_employer", "21.065"], ["payroll_si_ceiling", "7410"], ["payroll_tax_mode", "brackets"], ["payroll_tax_brackets", "0 0\n13846 20\n22491 30\n37285 40"]]) {
    expect((await call("PUT", `/v1/country-rules/${key}`, { text })).statusCode).toBe(200);
  }
});
afterAll(async () => { await wipe(); await app.close(); await db.$disconnect(); });

describe("зарплата по API", () => {
  let anna = "", ivan = "", bank = "";
  it("работники", async () => {
    expect((await call("POST", "/v1/employees", { name: "Анна", startDate: "2026-11-01", payType: "MONTHLY" })).json().code).toBe("gross_invalid");
    anna = (await call("POST", "/v1/employees", { name: "Анна", startDate: "2026-11-01", payType: "MONTHLY", grossMonthly: "3000", iban: "AT611904300234573201" })).json().employee.id;
    ivan = (await call("POST", "/v1/employees", { name: "Иван", startDate: "2026-11-01", payType: "HOURLY", hourlyRate: "15" })).json().employee.id;
    bank = (await call("POST", "/v1/money-accounts", { kind: "BANK", name: "Банк", unit: "EUR" })).json().money_account.id;
    expect(anna && ivan && bank).toBeTruthy();
  });
  it("черновик, часы, поправка, проведение", async () => {
    const d = await call("POST", "/v1/payroll/2026-12/draft", {});
    expect(d.json().run.lines).toHaveLength(2);
    expect((await call("POST", "/v1/payroll/2026-12/post", {})).json().code).toBe("gross_zero");
    let r = (await call("PATCH", `/v1/payroll/2026-12/lines/${ivan}`, { hours: "40" })).json().run;
    const iv = r.lines.find((l: { employee: string }) => l.employee === ivan);
    expect(iv.gross).toBe("600");
    r = (await call("PATCH", `/v1/payroll/2026-12/lines/${anna}`, { tax: "300" })).json().run;
    const an = r.lines.find((l: { employee: string }) => l.employee === anna);
    expect([an.tax, an.net, an.manual]).toEqual(["300", "2157.9", ["tax"]]);
    // пересчёт черновика поправку не трогает
    const again = (await call("POST", "/v1/payroll/2026-12/draft", {})).json().run.lines.find((l: { employee: string }) => l.employee === anna);
    expect(again.tax).toBe("300");
    const p = await call("POST", "/v1/payroll/2026-12/post", {});
    expect(p.json().run.status).toBe("POSTED");
    expect((await call("PATCH", `/v1/payroll/2026-12/lines/${anna}`, { tax: "1" })).json().code).toBe("run_posted");
  });
  it("выплата, уплата, отмена проведения запрещена после выплаты, книга сходится", async () => {
    const run = (await call("GET", "/v1/payroll/2026-12")).json().run;
    const net = (await call("POST", "/v1/payroll/2026-12/pay", { what: "net", moneyAccount: bank, date: "2027-01-02" })).json();
    expect(net.run.pay_entry).toBeTruthy();
    expect((await call("POST", "/v1/payroll/2026-12/pay", { what: "net", moneyAccount: bank })).json().code).toBe("already_paid");
    expect((await call("POST", "/v1/payroll/2026-12/unpost", { reason: "ошибка" })).json().code).toBe("run_paid");
    await call("POST", "/v1/payroll/2026-12/pay", { what: "dues", moneyAccount: bank, date: "2027-01-02" });
    const tb = (await call("GET", "/v1/reports/trial-balance?from=2020-01-01&to=2099-12-31")).json();
    expect(tb.totals.debit).toBe(tb.totals.credit);
    const bal = (code: string) => tb.accounts.find((x: { code: string }) => x.code === code)?.closing ?? "0";
    expect(new Dec(bal("25")).isZero()).toBe(true);
    expect(new Dec(bal("251")).isZero()).toBe(true);
    const cost = new Dec(run.totals.gross).plus(run.totals.siEmployer);
    expect(new Dec(bal("53")).plus(bal("531")).toString()).toBe(cost.toString());
  });
  it("отмена проведения до выплат возвращает черновик", async () => {
    await call("POST", "/v1/payroll/2026-11/draft", {});
    await call("PATCH", `/v1/payroll/2026-11/lines/${ivan}`, { hours: "10" });
    expect((await call("POST", "/v1/payroll/2026-11/post", {})).json().run.status).toBe("POSTED");
    expect((await call("POST", "/v1/payroll/2026-11/unpost", { reason: "ошибка в часах" })).json().run.status).toBe("DRAFT");
  });
});
