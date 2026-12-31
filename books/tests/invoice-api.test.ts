import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { Dec } from "../src/core/money.js";
import {
  agingBucket, baseCleared, invoiceTotals, issueLines, parseInvoiceLines, paymentLines, type InvLine, type Totals,
} from "../src/core/invoice-rules.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "c".repeat(48);
const app = buildApp({ db, adminKey: ADMIN });
let h: Record<string, string>;
const call = (method: string, path: string, payload?: unknown) =>
  app.inject({ method: method as "GET", url: path, headers: h, payload: payload as object });
const by = "Анна";

beforeAll(async () => {
  await purgeTenants(db, { source: "inv-test" });
  const pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "t", source: "inv-test" } })).json().key;
  const t = (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId: "i1", name: "Лавка", country: "AT", baseCurrency: "EUR", profiles: ["trade"], locale: "ru" } })).json().tenant;
  const k = (await app.inject({ method: "POST", url: `/v1/tenants/${t.id}/keys`, headers: { authorization: `Bearer ${pk}` }, payload: { name: "k" } })).json().key;
  h = { authorization: `Bearer ${k}` };
});
afterAll(async () => { await purgeTenants(db, { source: "inv-test" }); await app.close(); await db.$disconnect(); });

describe("правила счёта", () => {
  const lines = parseInvoiceLines([
    { description: "Чай", qty: "3", price: "10,00", taxPercent: "20" },
    { description: "", qty: "", price: "", taxPercent: "" },
    { description: "Доставка", price: "5", taxPercent: "10" },
  ], 2) as InvLine[];
  it("пустой ряд формы пропускается, пустое количество — одна штука", () => {
    expect(lines.map((l) => [l.n, l.qty.toString()])).toEqual([[1, "3"], [2, "1"]]);
    expect(parseInvoiceLines([{ description: "x", price: "1", taxPercent: "100" }], 2)).toEqual({ code: "line_tax_invalid", line: 1 });
    expect(parseInvoiceLines([{ qty: "1", price: "1" }], 2)).toEqual({ code: "line_description_required", line: 1 });
    expect(parseInvoiceLines([], 2)).toEqual({ code: "lines_required" });
  });
  it("налог сверху и налог внутри цены, округление по строке", () => {
    const ex = invoiceTotals(lines, false, 2) as Totals;
    expect([ex.net, ex.tax, ex.gross].map(String)).toEqual(["35", "6.5", "41.5"]);
    expect(ex.byRate.map((g) => [g.percent.toString(), g.tax.toString()])).toEqual([["20", "6"], ["10", "0.5"]]);
    const inc = invoiceTotals(lines, true, 2) as Totals;
    expect([inc.net, inc.tax, inc.gross].map(String)).toEqual(["29.55", "5.45", "35"]);
  });
  it("выставление в валюте: долг равен сумме оценок строк до цента", () => {
    const tot = invoiceTotals(lines, false, 2) as Totals;
    const b = issueLines("SALE", lines, tot, () => "41", "cp", { unit: "USD", base: "EUR", rate: new Dec("0.9137"), baseDp: 2 }, "m");
    const credit = b.lines.filter((l) => l.side === "C").reduce((a, l) => a.plus(l.baseAmount!), new Dec(0));
    expect(credit.toString()).toBe(b.grossBase.toString());
    expect(b.lines[0]).toMatchObject({ accountKey: "receivables", side: "D", counterparty: "cp" });
    const p = issueLines("PURCHASE", lines, tot, () => "58", "cp", { unit: "EUR", base: "EUR", rate: new Dec(1), baseDp: 2 }, "m");
    expect(p.lines.map((l) => l.side + (l.accountKey ?? l.account))).toEqual(["D58", "D58", "Dvat_input", "Dvat_input", "Cpayables"]);
  });
  it("последняя оплата гасит остаток долга целиком; курсовая разница своей строкой", () => {
    expect(baseCleared(new Dec(33), new Dec(100), new Dec("91.37"), new Dec(0), new Dec(0), 2).toString()).toBe("30.15");
    expect(baseCleared(new Dec(67), new Dec(100), new Dec("91.37"), new Dec(33), new Dec("30.15"), 2).toString()).toBe("61.22");
    const m = { unit: "USD", base: "EUR", rate: new Dec("0.95"), baseDp: 2 };
    const sale = paymentLines("SALE", "bank", "cp", new Dec(100), m, new Dec(95), new Dec("91.37"), "m");
    expect(sale.at(-1)).toMatchObject({ accountKey: "fx_gain", side: "C", amount: "3.63", unit: "EUR" });
    const buy = paymentLines("PURCHASE", "bank", "cp", new Dec(100), m, new Dec(95), new Dec("91.37"), "m");
    expect(buy.at(-1)).toMatchObject({ accountKey: "fx_loss", side: "D", amount: "3.63" });
  });
  it("старение по дням просрочки", () => {
    expect(agingBucket("2026-12-31", "2026-12-31")).toBe("current");
    expect(agingBucket("2026-12-01", "2026-12-31")).toBe("d1_30");
    expect(agingBucket("2026-09-01", "2026-12-31")).toBe("d90p");
  });
});

describe("счета продажи и покупки", () => {
  let customer: string, supplier: string, bank: string, usdBank: string, inv: string, bill: string;
  const tb = async () => {
    const r = (await call("GET", "/v1/reports/trial-balance?from=2026-01-01&to=2026-12-31")).json();
    return new Map<string, string>(r.accounts.map((x: { system_key: string | null; code: string; closing: string }) => [x.system_key ?? x.code, x.closing]));
  };

  it("черновик без номера; выставление даёт номер и проводку долга", async () => {
    customer = (await call("POST", "/v1/counterparties", { kind: "CUSTOMER", name: "ООО Ромашка" })).json().counterparty.id;
    supplier = (await call("POST", "/v1/counterparties", { kind: "SUPPLIER", name: "Чайный двор" })).json().counterparty.id;
    bank = (await call("POST", "/v1/money-accounts", { kind: "BANK", name: "Банк", unit: "EUR" })).json().money_account.id;
    usdBank = (await call("POST", "/v1/money-accounts", { kind: "BANK", name: "Банк USD", unit: "USD" })).json().money_account.id;
    const bad = (await call("POST", "/v1/invoices", { kind: "SALE", counterparty: customer, lines: [{ description: "x", price: "1", account: "58" }], by })).json();
    expect(bad.code).toBe("line_account_invalid");
    const r = (await call("POST", "/v1/invoices", { kind: "SALE", counterparty: customer, date: "2026-12-01", dueDate: "2026-12-10", lines: [{ description: "Чай", qty: "3", price: "10", taxPercent: "20" }], by })).json();
    expect(r.invoice.status).toBe("DRAFT");
    expect(r.invoice.number).toBeNull();
    inv = r.invoice.id;
    const i = (await call("POST", `/v1/invoices/${inv}/issue`, { by })).json();
    expect(i.invoice).toMatchObject({ status: "ISSUED", number: 1, gross: "36", due: "36", pay_state: "unpaid", overdue: true });
    expect((await call("POST", `/v1/invoices/${inv}/issue`, { by })).json().code).toBe("not_draft");
    const t = await tb();
    expect([t.get("receivables"), t.get("sales"), t.get("vat_output")]).toEqual(["36", "-30", "-6"]);
  });

  it("частичная оплата, переплата — отказ, остаток гасит долг, отмена оплаты возвращает долг", async () => {
    expect((await call("POST", `/v1/invoices/${inv}/payments`, { moneyAccount: usdBank, amount: "10", by })).json().code).toBe("money_unit_mismatch");
    expect((await call("POST", `/v1/invoices/${inv}/payments`, { moneyAccount: bank, amount: "40", by })).json().code).toBe("amount_exceeds_due");
    const p1 = (await call("POST", `/v1/invoices/${inv}/payments`, { moneyAccount: bank, amount: "16", date: "2026-12-05", externalId: "p1", by })).json();
    expect(p1.invoice).toMatchObject({ paid: "16", due: "20", pay_state: "partial" });
    expect((await call("POST", `/v1/invoices/${inv}/payments`, { moneyAccount: bank, amount: "16", date: "2026-12-05", externalId: "p1", by })).json().created).toBe(false);
    const p2 = (await call("POST", `/v1/invoices/${inv}/payments`, { moneyAccount: bank, date: "2026-12-06", by })).json();
    expect(p2.invoice).toMatchObject({ due: "0", pay_state: "paid", overdue: false });
    expect((await tb()).get("receivables")).toBe("0");
    expect((await call("POST", `/v1/invoices/${inv}/cancel`, { reason: "ошибка", by })).json().code).toBe("has_payments");
    const rev = (await call("POST", `/v1/invoices/${inv}/payments/${p2.payment}/reverse`, { by })).json();
    expect(rev.invoice).toMatchObject({ due: "20", pay_state: "partial" });
    expect((await call("POST", `/v1/invoices/${inv}/payments/${p2.payment}/reverse`, { by })).json().code).toBe("already_reversed");
    expect((await tb()).get("receivables")).toBe("20");
  });

  it("счёт поставщика: номер поставщика один раз, кредиторка, отмена сторно", async () => {
    const mk = (ref: string) => call("POST", "/v1/invoices", { kind: "PURCHASE", counterparty: supplier, supplierRef: ref, date: "2026-12-02", pricesIncludeTax: true, issue: true, lines: [{ description: "Чай оптом", qty: "10", price: "12", taxPercent: "20", account: "17" }], by });
    const r = (await mk("A-77")).json();
    bill = r.invoice.id;
    expect(r.invoice).toMatchObject({ status: "ISSUED", number: 1, supplier_ref: "A-77", net: "100", tax: "20", gross: "120" });
    expect((await mk("A-77")).json().code).toBe("supplier_ref_taken");
    let t = await tb();
    expect([t.get("payables"), t.get("inventory"), t.get("vat_input")]).toEqual(["-120", "100", "20"]);
    expect((await call("POST", `/v1/invoices/${bill}/cancel`, { reason: "x", by })).json().code).toBe("reason_required");
    const c = (await call("POST", `/v1/invoices/${bill}/cancel`, { reason: "двойной ввод", by })).json();
    expect(c.invoice).toMatchObject({ status: "CANCELLED", cancel_reason: "двойной ввод" });
    t = await tb();
    expect([t.get("payables"), t.get("inventory")]).toEqual(["0", "0"]);
  });

  it("счёт в долларах: выставление и оплата по своим курсам, разница — курсовая", async () => {
    await call("PUT", "/v1/rates", { rates: [{ date: "2026-12-01", unit: "USD", rate: "0.9", source: "test" }, { date: "2026-12-20", unit: "USD", rate: "0.95", source: "test" }] });
    const r = (await call("POST", "/v1/invoices", { kind: "SALE", counterparty: customer, unit: "USD", date: "2026-12-03", issue: true, lines: [{ description: "Консультация", price: "100" }], by })).json();
    expect(r.invoice).toMatchObject({ number: 2, gross: "100", gross_base: "90" });
    await call("POST", `/v1/invoices/${r.invoice.id}/payments`, { moneyAccount: usdBank, date: "2026-12-20", by });
    const t = await tb();
    expect(t.get("fx_gain")).toBe("-5");
    expect(t.get("receivables")).toBe("20");
  });

  it("старение и список открытых", async () => {
    const aging = (await call("GET", "/v1/reports/aging?kind=SALE")).json();
    const eur = aging.rows.find((x: { unit: string }) => x.unit === "EUR");
    expect(eur).toMatchObject({ name: "ООО Ромашка", total: "20", count: 1 });
    const open = (await call("GET", "/v1/invoices?kind=SALE&filter=open")).json().invoices;
    expect(open.map((x: { number: number }) => x.number)).toEqual([1]);
    const d = (await call("POST", "/v1/invoices", { kind: "SALE", counterparty: customer, lines: [{ description: "x", price: "1" }], by })).json().invoice.id;
    expect((await call("DELETE", `/v1/invoices/${d}`, { by })).json().ok).toBe(true);
    expect((await call("DELETE", `/v1/invoices/${inv}`, { by })).json().code).toBe("not_draft");
  });
});
