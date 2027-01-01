import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { Dec } from "../src/core/money.js";
import { isSettlement, parseVatPeriod, periodOf, prevPeriod, recentPeriods, vatSummary, type VatLine } from "../src/core/vat-rules.js";

describe("правила сводки НДС", () => {
  it("периоды: месяц, квартал, год; предыдущий и последние", () => {
    expect(parseVatPeriod("2026-02")).toEqual({ key: "2026-02", kind: "month", from: "2026-02-01", to: "2026-02-28" });
    expect(parseVatPeriod("2028-02")?.to).toBe("2028-02-29");
    expect(parseVatPeriod("2026-q4")).toEqual({ key: "2026-Q4", kind: "quarter", from: "2026-10-01", to: "2026-12-31" });
    expect(parseVatPeriod("2026")?.to).toBe("2026-12-31");
    expect([parseVatPeriod("2026-13"), parseVatPeriod("2026-Q5"), parseVatPeriod("abc"), parseVatPeriod("")]).toEqual([null, null, null, null]);
    expect(prevPeriod(periodOf("quarter", "2027-01-15")).key).toBe("2026-Q4");
    expect(prevPeriod(periodOf("month", "2027-01-01")).key).toBe("2026-12");
    expect(recentPeriods("month", "2027-01-15", 3).map((p) => p.key)).toEqual(["2027-01", "2026-12", "2026-11"]);
  });

  it("ставки раздельно, сторно вычитается, строка без ставки своей строкой, уплата отдельно", () => {
    const L = (entryId: string, key: VatLine["key"], side: "D" | "C", base: string, rate?: string, tb?: string): VatLine =>
      ({ entryId, key, side, base: new Dec(base), taxRate: rate ? new Dec(rate) : null, taxBase: tb ? new Dec(tb) : null });
    const s = vatSummary([
      L("a", "vat_output", "C", "20", "20", "100"),
      L("a", "vat_output", "C", "1", "10", "10"),
      L("b", "vat_output", "D", "20", "20", "100"), // сторно
      L("c", "vat_output", "C", "20", "20", "100"),
      L("d", "vat_output", "C", "5"),                  // без ставки
      L("e", "vat_input", "D", "8", "20", "40"),
      L("p", "vat_output", "D", "10"),                 // уплата
    ], new Set(["p"]));
    expect(s.output.map((r) => [r.rate, r.base?.toString() ?? null, r.tax.toString()])).toEqual([["20", "100", "20"], ["10", "10", "1"], [null, null, "5"]]);
    expect(s.input.map((r) => [r.rate, r.tax.toString()])).toEqual([["20", "8"]]);
    expect([s.outputTax, s.inputTax, s.payable, s.settled].map(String)).toEqual(["26", "8", "18", "10"]);
    expect(s.settlementEntries).toBe(1);
  });

  it("расчёт с бюджетом — только налог и деньги", () => {
    expect(isSettlement([{ tax: true, money: false }, { tax: false, money: true }])).toBe(true);
    expect(isSettlement([{ tax: true, money: false }, { tax: false, money: false }])).toBe(false);
    expect(isSettlement([{ tax: false, money: true }, { tax: false, money: true }])).toBe(false);
  });
});

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "v".repeat(48);
const app = buildApp({ db, adminKey: ADMIN });
let h: Record<string, string>;
const call = (method: string, path: string, payload?: unknown) => app.inject({ method: method as "GET", url: path, headers: h, payload: payload as object });
const by = "Анна";

beforeAll(async () => {
  await purgeTenants(db, { source: "vat-test" });
  const pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "t", source: "vat-test" } })).json().key;
  const t = (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId: "v1", name: "Лавка", country: "AT", baseCurrency: "EUR", profiles: ["trade"], locale: "ru" } })).json().tenant;
  const k = (await app.inject({ method: "POST", url: `/v1/tenants/${t.id}/keys`, headers: { authorization: `Bearer ${pk}` }, payload: { name: "k" } })).json().key;
  h = { authorization: `Bearer ${k}` };
});
afterAll(async () => { await purgeTenants(db, { source: "vat-test" }); await app.close(); await db.$disconnect(); });

describe("сводка НДС по журналу", () => {
  it("счета пишут ставку и базу, ручная проводка без ставки, уплата в бюджет отдельно", async () => {
    const cust = (await call("POST", "/v1/counterparties", { kind: "CUSTOMER", name: "Ромашка" })).json().counterparty.id;
    const sup = (await call("POST", "/v1/counterparties", { kind: "SUPPLIER", name: "Двор" })).json().counterparty.id;
    const bank = (await call("POST", "/v1/money-accounts", { kind: "BANK", name: "Банк", unit: "EUR" })).json().money_account.id;
    await call("POST", "/v1/invoices", { kind: "SALE", counterparty: cust, date: "2026-12-03", issue: true, lines: [
      { description: "Чай", qty: "5", price: "20", taxPercent: "20" }, { description: "Книга", price: "50", taxPercent: "10" }], by });
    await call("POST", "/v1/invoices", { kind: "PURCHASE", counterparty: sup, supplierRef: "S1", date: "2026-12-04", issue: true, lines: [
      { description: "Опт", price: "40", taxPercent: "20", account: "17" }], by });
    // Ставка только у счёта налога.
    expect((await call("POST", "/v1/entries", { date: "2026-12-05", lines: [
      { accountKey: "receivables", side: "D", amount: "12", taxRate: "20", taxBase: "10" }, { accountKey: "vat_output", side: "C", amount: "12" }] })).json().code).toBe("tax_rate_account");
    expect((await call("POST", "/v1/entries", { date: "2026-12-05", lines: [
      { accountKey: "receivables", side: "D", amount: "12" }, { accountKey: "vat_output", side: "C", amount: "12", taxRate: "20" }] })).json().code).toBe("tax_rate_pair");
    const manual = (await call("POST", "/v1/entries", { date: "2026-12-05", lines: [
      { accountKey: "receivables", side: "D", amount: "3" }, { accountKey: "vat_output", side: "C", amount: "3" }] })).json();
    expect(manual.ok).toBe(true);
    // Уплата в бюджет за ноябрь.
    expect((await call("POST", "/v1/entries", { date: "2026-12-10", lines: [
      { accountKey: "vat_output", side: "D", amount: "7" }, { moneyAccount: bank, side: "C", amount: "7" }] })).json().ok).toBe(true);

    const r = (await call("GET", "/v1/reports/vat?period=2026-12")).json();
    expect(r.output.map((x: { rate: string | null; base: string | null; tax: string }) => [x.rate, x.base, x.tax])).toEqual([["20", "100", "20"], ["10", "50", "5"], [null, null, "3"]]);
    expect(r.input.map((x: { rate: string; base: string; tax: string }) => [x.rate, x.base, x.tax])).toEqual([["20", "40", "8"]]);
    expect([r.output_tax, r.input_tax, r.payable, r.settled, r.balance_end]).toEqual(["28", "8", "20", "7", "13"]);
    expect(r.filing_kind).toBe("month");
    expect((await call("GET", "/v1/reports/vat?period=2026-Q4")).json().payable).toBe("20");
    expect((await call("GET", "/v1/reports/vat?period=2027-01")).json().output).toEqual([]);
    expect((await call("GET", "/v1/reports/vat?period=nope")).json().code).toBe("period_invalid");
    // Сторно ручной проводки гасит строку «ставка не названа».
    await call("POST", `/v1/entries/${manual.entry.id}/reverse`, { date: "2026-12-06" });
    expect((await call("GET", "/v1/reports/vat?period=2026-12")).json().output_tax).toBe("25");
  });
});
