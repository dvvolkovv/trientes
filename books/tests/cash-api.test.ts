import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { Dec } from "../src/core/money.js";
import { differenceLines, moveLines, parseCashAmount, salesLines, zTotals } from "../src/core/cash-rules.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "c".repeat(48);
const app = buildApp({ db, adminKey: ADMIN });
let h: Record<string, string>;
const call = (method: string, path: string, payload?: unknown) =>
  app.inject({ method: method as "GET", url: path, headers: h, payload: payload as object });

async function wipe() {
  await purgeTenants(db, { source: "cash-test" });
}

beforeAll(async () => {
  await wipe();
  const pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "t", source: "cash-test" } })).json().key;
  const t = (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId: "k1", name: "Лавка", country: "AT", baseCurrency: "EUR", profiles: ["trade"], locale: "ru" } })).json().tenant;
  const k = (await app.inject({ method: "POST", url: `/v1/tenants/${t.id}/keys`, headers: { authorization: `Bearer ${pk}` }, payload: { name: "k" } })).json().key;
  h = { authorization: `Bearer ${k}` };
});
afterAll(async () => { await wipe(); await app.close(); await db.$disconnect(); });

describe("правила смены", () => {
  it("сумма из формы: запятая и пробелы, не больше знаков единицы", () => {
    expect(parseCashAmount("1 234,50", 2)!.toString()).toBe("1234.5");
    expect(parseCashAmount("1,234", 2)).toBeNull();
    expect(parseCashAmount("0", 2)).toBeNull();
    expect(parseCashAmount("0", 2, true)!.toString()).toBe("0");
    expect(parseCashAmount("-5", 2)).toBeNull();
  });
  it("расхождение: излишек в доход (или вводный остаток), недостача в недостачи, ноль — ничего", () => {
    expect(differenceLines("c", new Dec(0), "m")).toBeNull();
    expect(differenceLines("c", new Dec(5), "m")!.map((l) => [l.side, l.moneyAccount ?? l.accountKey])).toEqual([["D", "c"], ["C", "other_income"]]);
    expect(differenceLines("c", new Dec(5), "m", "opening")![1].accountKey).toBe("opening");
    expect(differenceLines("c", new Dec(-5), "m")!.map((l) => [l.side, l.moneyAccount ?? l.accountKey, l.amount])).toEqual([["D", "shortages", "5"], ["C", "c", "5"]]);
  });
  it("внесение и инкассация меняют стороны, выручка гасит расчёты с покупателями", () => {
    expect(moveLines("CASH_IN", "c", { accountKey: "transit" }, new Dec(1), "m").map((l) => l.side + (l.moneyAccount ?? l.accountKey))).toEqual(["Dc", "Ctransit"]);
    expect(moveLines("CASH_OUT", "c", { moneyAccount: "b" }, new Dec(1), "m").map((l) => l.side + (l.moneyAccount ?? l.accountKey))).toEqual(["Db", "Cc"]);
    expect(salesLines("c", new Dec(1), "m")[1].accountKey).toBe("receivables");
  });
  it("Z-отчёт называет движения мимо смены, а не прячет их", () => {
    const z = zTotals({ openingCount: new Dec(100), cashIn: new Dec(50), cashOut: new Dec(120), cashSales: new Dec(200), closingBook: new Dec(240), counted: new Dec(235) });
    expect(z.expected.toString()).toBe("230");
    expect(z.other.toString()).toBe("10");
    expect(z.difference.toString()).toBe("-5");
  });
});

describe("кассы и смены", () => {
  let cash: string, bank: string, shift: string;
  const balance = async () => (await call("GET", "/v1/cash-desks")).json().cash_desks.find((d: { id: string }) => d.id === cash).balance;

  it("касса заводится со своим счётом под «Кассой» и аналитикой", async () => {
    expect((await call("POST", "/v1/cash-desks", { name: "Касса 1", unit: "BTC" })).json().code).toBe("desk_needs_fiat");
    const r = (await call("POST", "/v1/cash-desks", { name: "Касса 1" })).json();
    cash = r.money_account;
    expect(r.unit).toBe("EUR");
    bank = (await call("POST", "/v1/money-accounts", { kind: "BANK", name: "Банк", unit: "EUR" })).json().money_account.id;
    const accs = (await call("GET", "/v1/accounts")).json().accounts;
    expect(accs.find((a: { code: string }) => a.code === "11.01").name).toBe("Касса 1");
    expect(accs.find((a: { system_key: string }) => a.system_key === "transit").name).toBe("Деньги в пути");
  });

  it("первая смена: насчитанное — вводный остаток; вторую разом не открыть", async () => {
    expect((await call("POST", `/v1/cash-desks/${cash}/shifts`, { count: "abc", cashier: "Анна" })).json().code).toBe("count_invalid");
    const r = (await call("POST", `/v1/cash-desks/${cash}/shifts`, { count: "100", cashier: "Анна" })).json();
    shift = r.shift.id;
    expect(r.shift.open_entry).toBeTruthy();
    expect(await balance()).toBe("100");
    expect((await call("POST", `/v1/cash-desks/${cash}/shifts`, { count: "100", cashier: "Анна" })).json().code).toBe("shift_already_open");
  });

  it("внесение из пути и инкассация в банк", async () => {
    expect((await call("POST", `/v1/shifts/${shift}/moves`, { kind: "CASH_IN", amount: "0", cashier: "Анна" })).json().code).toBe("amount_invalid");
    expect((await call("POST", `/v1/shifts/${shift}/moves`, { kind: "CASH_OUT", amount: "1", counter: cash, cashier: "Анна" })).json().code).toBe("counter_unknown");
    expect((await call("POST", `/v1/shifts/${shift}/moves`, { kind: "CASH_IN", amount: "50", cashier: "Анна" })).statusCode).toBe(201);
    expect((await call("POST", `/v1/shifts/${shift}/moves`, { kind: "CASH_OUT", amount: "120", counter: bank, memo: "в банк", cashier: "Анна" })).statusCode).toBe(201);
    expect(await balance()).toBe("30");
  });

  it("Z-отчёт: выручка гасит покупателей, недостача проводкой, повтор — отказ", async () => {
    const r = (await call("POST", `/v1/shifts/${shift}/close`, { cash_sales: "200", counted: "225", cashier: "Анна" })).json();
    expect(r.shift.status).toBe("CLOSED");
    expect(r.shift.closing_book).toBe("230");
    expect(r.shift.difference).toBe("-5");
    expect(await balance()).toBe("225");
    expect((await call("POST", `/v1/shifts/${shift}/close`, { counted: "225", cashier: "Анна" })).json().code).toBe("shift_closed");
    const z = (await call("GET", `/v1/shifts/${shift}`)).json().shift;
    expect(z.moves.length).toBe(2);
    const today = new Date().toISOString().slice(0, 10);
    const tb = (await call("GET", `/v1/reports/trial-balance?from=${today}&to=${today}`)).json();
    expect(tb.totals.debit).toBe(tb.totals.credit);
    const row = (k: string) => tb.accounts.find((a: { system_key: string }) => a.system_key === k);
    expect(row("shortages").debit).toBe("5");
    expect(row("receivables").credit).toBe("200");
    expect(row("opening").credit).toBe("100");
    // Сверка платформы видит только присланное ею: кассовые проводки в неё не идут.
    const hj = (await call("GET", `/v1/reports/trial-balance?from=${today}&to=${today}&source=hj`)).json();
    expect(hj.totals.debit).toBe("0");
    expect((await call("GET", `/v1/reports/trial-balance?from=${today}&to=${today}&source=HJ:`)).json().code).toBe("source_invalid");
  });

  it("следующая смена при совпавшем пересчёте проводки не делает", async () => {
    const r = (await call("POST", `/v1/cash-desks/${cash}/shifts`, { count: "225", cashier: "Борис" })).json();
    expect(r.shift.number).toBe(2);
    expect(r.shift.open_entry).toBeNull();
  });
});
