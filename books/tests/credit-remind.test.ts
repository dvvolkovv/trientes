import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { Dec } from "../src/core/money.js";
import { creditDebtBase, creditLines } from "../src/core/invoice-rules.js";
import { letterAmount, letterDate, letterNo, letterParts, nextReminderLevel } from "../src/core/reminders.js";

describe("правила кредитового счёта и напоминаний", () => {
  it("кредитовый — строки выставления обратной стороной", () => {
    expect(creditLines([{ accountKey: "receivables", side: "D", amount: "10" }, { account: "41", side: "C", amount: "10" }]).map((l) => l.side)).toEqual(["C", "D"]);
  });
  it("закрывая остаток целиком, гасит ровно остаток; копейка — курсовой строкой", () => {
    const lines = [{ accountKey: "receivables", side: "C" as const, amount: "10", baseAmount: "9.13" }, { account: "41", side: "D" as const, amount: "10", baseAmount: "9.13" }];
    const out = creditDebtBase("SALE", lines, new Dec("9.14"), "EUR", "m");
    expect(out[0].baseAmount).toBe("9.14");
    expect(out.at(-1)).toMatchObject({ accountKey: "fx_loss", side: "D", amount: "0.01" });
    expect(creditDebtBase("SALE", lines, new Dec("9.13"), "EUR", "m")).toBe(lines);
  });
  it("уровень напоминания — выше прежнего о тех же счетах, не выше трёх", () => {
    expect(nextReminderLevel(["a"], [])).toBe(1);
    expect(nextReminderLevel(["a", "b"], [{ level: 1, invoiceIds: ["b"] }])).toBe(2);
    expect(nextReminderLevel(["c"], [{ level: 2, invoiceIds: ["b"] }])).toBe(1);
    expect(nextReminderLevel(["a"], [{ level: 3, invoiceIds: ["a"] }])).toBe(3);
    expect(letterParts(3, "de", "X").subject).toBe("Letzte Mahnung");
    expect(letterParts(9, "xx", "X").subject).toBe("Final payment reminder");
    expect(letterAmount(new Dec("1234.5"), "de", 2, "EUR")).toBe("1.234,50 EUR");
    expect(letterDate("2026-11-16", "de")).toBe("16.11.2026");
    expect(letterNo(1, "de")).toBe("Nr. 1");
  });
});

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "e".repeat(48);
const app = buildApp({ db, adminKey: ADMIN });
let h: Record<string, string>;
let tenantId: string;
const call = (method: string, path: string, payload?: unknown) => app.inject({ method: method as "GET", url: path, headers: h, payload: payload as object });
const by = "Анна";
let customer: string, bank: string;

async function sale(price: string, date: string, due: string) {
  const r = await call("POST", "/v1/invoices", { kind: "SALE", counterparty: customer, date, dueDate: due, issue: true, lines: [{ description: "Работа", price, taxPercent: "20" }], by });
  expect(r.statusCode).toBe(201);
  return r.json().invoice;
}
async function tb(code: string) {
  const r = (await call("GET", "/v1/reports/trial-balance?from=2026-01-01&to=2026-12-31")).json();
  return r.accounts.find((a: { code: string }) => a.code === code)?.closing ?? "0";
}

beforeAll(async () => {
  await purgeTenants(db, { source: "credit-test" });
  const pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "t", source: "credit-test" } })).json().key;
  const t = (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId: "c1", name: "Лавка", country: "AT", baseCurrency: "EUR", profiles: ["services"], locale: "ru" } })).json().tenant;
  tenantId = t.id;
  const k = (await app.inject({ method: "POST", url: `/v1/tenants/${t.id}/keys`, headers: { authorization: `Bearer ${pk}` }, payload: { name: "k" } })).json().key;
  h = { authorization: `Bearer ${k}` };
  customer = (await call("POST", "/v1/counterparties", { kind: "CUSTOMER", name: "ООО Ромашка", email: "buh@romashka.example" })).json().counterparty.id;
  bank = (await call("POST", "/v1/money-accounts", { kind: "BANK", name: "Банк", unit: "EUR" })).json().money_account.id;
});
afterAll(async () => { await purgeTenants(db, { source: "credit-test" }); await app.close(); await db.$disconnect(); });

describe("кредитовый счёт", () => {
  it("уменьшает долг на часть, не больше остатка, свой номер, отмена возвращает долг", async () => {
    const inv = await sale("100", "2026-12-01", "2026-12-15"); // 120 с налогом
    const tooBig = await call("POST", `/v1/invoices/${inv.id}/credit-notes`, { issue: true, date: "2026-12-05", lines: [{ description: "Возврат", price: "101", taxPercent: "20" }], by });
    expect(tooBig.json().code).toBe("credit_exceeds_due");
    const cn = await call("POST", `/v1/invoices/${inv.id}/credit-notes`, { issue: true, date: "2026-12-05", lines: [{ description: "Скидка за задержку", price: "25", taxPercent: "20" }], by });
    expect(cn.statusCode).toBe(201);
    expect(cn.json().invoice).toMatchObject({ is_credit: true, number: 1, gross: "30", credit_of: { id: inv.id, number: inv.number } });
    const orig = (await call("GET", `/v1/invoices/${inv.id}`)).json().invoice;
    expect(orig).toMatchObject({ credited: "30", due: "90", pay_state: "unpaid" });
    expect(await tb("16")).toBe("90");
    expect(await tb("41")).toBe("-75");
    expect((await call("POST", `/v1/invoices/${cn.json().invoice.id}/payments`, { moneyAccount: bank, by })).json().code).toBe("is_credit_note");
    expect((await call("POST", `/v1/invoices/${inv.id}/cancel`, { reason: "ошибка", by })).json().code).toBe("has_credits");
    // НДС: кредитовый счёт уменьшает налог к уплате.
    const vat = (await call("GET", "/v1/reports/vat?period=2026-12")).json();
    expect(vat.output_tax).toBe("15");
    expect(vat.output).toEqual([{ rate: "20", base: "75", tax: "15", lines: 2 }]);
    const pay = await call("POST", `/v1/invoices/${inv.id}/payments`, { moneyAccount: bank, date: "2026-12-10", by });
    expect(pay.json().invoice).toMatchObject({ due: "0", pay_state: "paid" });
    expect((await call("POST", `/v1/invoices/${cn.json().invoice.id}/credit-notes`, { lines: [{ description: "x", price: "1" }], by })).json().code).toBe("credit_of_credit");
    const undo = await call("POST", `/v1/invoices/${cn.json().invoice.id}/cancel`, { reason: "передумали", by });
    expect(undo.statusCode).toBe(200);
    const after = (await call("GET", `/v1/invoices/${inv.id}`)).json().invoice;
    expect(after).toMatchObject({ credited: "0", due: "30", pay_state: "partial" });
  });
});

describe("одна оплата на несколько счетов", () => {
  it("одна проводка, суммы по счетам, отмена — всех вместе", async () => {
    const a = await sale("50", "2026-12-02", "2026-12-20"); // 60
    const b = await sale("10", "2026-12-02", "2026-12-20"); // 12
    const over = await call("POST", "/v1/invoice-payments", { moneyAccount: bank, date: "2026-12-21", allocations: [{ invoice: a.id, amount: "70" }, { invoice: b.id }], by });
    expect(over.json().code).toBe("amount_exceeds_due");
    const twice = await call("POST", "/v1/invoice-payments", { moneyAccount: bank, allocations: [{ invoice: a.id }, { invoice: a.id }], by });
    expect(twice.json().code).toBe("invoice_twice");
    const r = await call("POST", "/v1/invoice-payments", { moneyAccount: bank, date: "2026-12-21", externalId: "bank-77", allocations: [{ invoice: a.id, amount: "40" }, { invoice: b.id }], by });
    expect(r.statusCode).toBe(201);
    const entry = r.json().entry;
    expect(r.json().payments.map((p: { amount: string }) => p.amount)).toEqual(["40", "12"]);
    const again = await call("POST", "/v1/invoice-payments", { moneyAccount: bank, date: "2026-12-21", externalId: "bank-77", allocations: [{ invoice: a.id, amount: "40" }, { invoice: b.id }], by });
    expect(again.json().created).toBe(false);
    expect((await db.entry.findUnique({ where: { id: entry } }))!.memo).toContain("№");
    const ia = (await call("GET", `/v1/invoices/${a.id}`)).json().invoice;
    expect(ia).toMatchObject({ due: "20", pay_state: "partial" });
    const rev = await call("POST", `/v1/invoices/${a.id}/payments/${ia.payments[0].id}/reverse`, { by });
    expect(rev.statusCode).toBe(200);
    const ib = (await call("GET", `/v1/invoices/${b.id}`)).json().invoice;
    expect(ib).toMatchObject({ due: "12", pay_state: "unpaid" });
    expect(ib.payments[0].reversed_at).not.toBeNull();
  });
});

describe("напоминания", () => {
  it("просроченные счета по должнику, уровень растёт, отметка записывает", async () => {
    const r = (await call("GET", "/v1/reminders")).json();
    const d = r.debtors.find((x: { counterparty: { id: string } }) => x.counterparty.id === customer);
    expect(d.next_level).toBe(1);
    expect(d.counterparty.email).toBe("buh@romashka.example");
    const first = await call("POST", "/v1/reminders", { counterparty: customer, unit: "EUR", locale: "de", by });
    expect(first.json().reminder.level).toBe(1);
    const second = await call("POST", "/v1/reminders", { counterparty: customer, unit: "EUR", by });
    expect(second.json().reminder.level).toBe(2);
    const none = await call("POST", "/v1/reminders", { counterparty: customer, unit: "USD", by });
    expect(none.json().code).toBe("nothing_overdue");
    expect(await db.invoiceReminder.count({ where: { tenantId } })).toBe(2);
  });
});
