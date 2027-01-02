import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { Dec } from "../src/core/money.js";
import { issueCost, itemMoves, parseDocLines, warehouseQty, type StockLine } from "../src/core/stock-rules.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "d".repeat(48);
const app = buildApp({ db, adminKey: ADMIN });

const L = (n: number, date: string, side: "D" | "C", qty: number, base: number, wh: string | null = null, extra: Partial<StockLine> = {}): StockLine =>
  ({ entryId: `e${n}`, number: n, date, side, qty: new Dec(qty), base: new Dec(base), warehouse: wh, reversedOn: null, isReversal: false, ...extra });

describe("правила склада", () => {
  it("средняя и FIFO, перемещение не трогает стоимость", () => {
    const ls = [L(1, "2026-01-01", "D", 10, 20, "A"), L(2, "2026-01-02", "D", 10, 40, "A"), L(3, "2026-01-03", "D", 5, 15, "B"), L(3, "2026-01-03", "C", 5, 15, "A")];
    expect(issueCost(ls, "AVERAGE", new Dec(15), 2).cost.toString()).toBe("45");
    expect(issueCost(ls, "FIFO", new Dec(15), 2).cost.toString()).toBe("40");
    expect(issueCost(ls, "FIFO", new Dec(25), 2).short.toString()).toBe("5");
    const q = warehouseQty(ls, "2099-01-01");
    expect(q.get("A")!.toString()).toBe("15");
    expect(q.get("B")!.toString()).toBe("5");
  });
  it("сторно уходит парой", () => {
    const ls = [L(1, "2026-01-01", "D", 10, 20), L(2, "2026-01-02", "D", 10, 40, null, { reversedOn: "2026-01-05" }), L(4, "2026-01-05", "C", 10, 40, null, { entryId: "e4", isReversal: true })];
    expect(itemMoves(ls, "2026-01-03")).toHaveLength(2);
    expect(itemMoves(ls, "2026-01-06")).toHaveLength(1);
    expect(issueCost(ls, "AVERAGE", new Dec(10), 2).cost.toString()).toBe("20");
  });
  it("строки документа", () => {
    expect(parseDocLines("RECEIPT", [{ item: "a", qty: "2", price: "1,5" }, {}], 2)).toEqual([{ n: 1, item: "a", qty: new Dec(2), cost: new Dec(3), counted: null }]);
    expect(parseDocLines("RECEIPT", [{ item: "a", qty: "2" }], 2)).toEqual({ code: "price_invalid", line: 1 });
    expect(parseDocLines("ISSUE", [{ item: "a", qty: "0" }], 2)).toEqual({ code: "qty_invalid", line: 1 });
    expect(parseDocLines("ISSUE", [{ item: "a", qty: "1" }, { item: "a", qty: "1" }], 2)).toEqual({ code: "item_repeated", line: 2 });
    expect(parseDocLines("COUNT", [{ item: "a", counted: "0" }], 2)).toEqual([{ n: 1, item: "a", qty: new Dec(0), cost: null, counted: new Dec(0) }]);
  });
});

let h: Record<string, string> = {};
const call = (method: string, path: string, payload?: unknown) => app.inject({ method: method as "GET", url: path, headers: h, payload: payload as object });
async function wipe() { await purgeTenants(db, { source: "stock-test" }); }

async function tenant(ext: string, method?: string) {
  const pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "t", source: "stock-test" } })).json().key;
  const t = (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId: ext, name: "Лавка", country: "AT", baseCurrency: "EUR", profiles: ["trade"], locale: "ru" } })).json().tenant;
  const k = (await app.inject({ method: "POST", url: `/v1/tenants/${t.id}/keys`, headers: { authorization: `Bearer ${pk}` }, payload: { name: "k" } })).json().key;
  h = { authorization: `Bearer ${k}` };
  if (method) expect((await call("PUT", "/v1/stock/method", { method })).statusCode).toBe(200);
}

beforeAll(wipe);
afterAll(async () => { await wipe(); await app.close(); await db.$disconnect(); });

describe("склад по API", () => {
  let A = "", B = "", tea = "", cup = "";
  const stock = async () => (await call("GET", "/v1/stock")).json();
  const row = async (id: string) => (await stock()).items.find((x: { id: string }) => x.id === id);
  const tb = async () => (await call("GET", "/v1/reports/trial-balance?from=2020-01-01&to=2099-12-31")).json().totals;

  it("заводим склады и позиции", async () => {
    await tenant("s1");
    A = (await call("POST", "/v1/dimensions", { kind: "WAREHOUSE", code: "a", name: "Склад A" })).json().dimension.id;
    B = (await call("POST", "/v1/dimensions", { kind: "WAREHOUSE", code: "b", name: "Склад B" })).json().dimension.id;
    tea = (await call("POST", "/v1/items", { name: "Чай", uom: "pcs" })).json().item.id;
    cup = (await call("POST", "/v1/items", { name: "Кружка", uom: "pcs" })).json().item.id;
    expect(A && B && tea && cup).toBeTruthy();
  });

  it("приход, средняя цена, перемещение, списание", async () => {
    const r1 = await call("POST", "/v1/stock/docs", { kind: "RECEIPT", date: "2026-11-01", warehouse: A, account: "33", lines: [{ item: tea, qty: 10, price: "2" }] });
    expect(r1.statusCode).toBe(201);
    expect((await call("POST", "/v1/stock/docs", { kind: "RECEIPT", date: "2026-11-02", warehouse: A, account: "21", lines: [{ item: tea, qty: 10, price: "4" }] })).statusCode).toBe(201);
    let t = await row(tea);
    expect([t.qty, t.cost, t.average]).toEqual(["20", "60", "3"]);
    expect((await call("POST", "/v1/stock/docs", { kind: "TRANSFER", date: "2026-11-03", warehouse: A, toWarehouse: B, lines: [{ item: tea, qty: 5 }] })).statusCode).toBe(201);
    t = await row(tea);
    expect(t.by_warehouse).toEqual(expect.arrayContaining([{ warehouse: A, qty: "15" }, { warehouse: B, qty: "5" }]));
    expect(t.cost).toBe("60");
    const w = await call("POST", "/v1/stock/docs", { kind: "ISSUE", date: "2026-11-04", warehouse: B, reason: "writeoff", lines: [{ item: tea, qty: 3 }] });
    expect(w.json().doc.lines[0].cost).toBe("9");
    expect((await row(tea)).cost).toBe("51");
  });

  it("отказы словами", async () => {
    expect((await call("POST", "/v1/stock/docs", { kind: "ISSUE", warehouse: B, reason: "writeoff", lines: [{ item: tea, qty: 3 }] })).json()).toMatchObject({ code: "stock_short", detail: "2" });
    expect((await call("POST", "/v1/stock/docs", { kind: "RECEIPT", date: "2026-10-01", warehouse: A, account: "33", lines: [{ item: tea, qty: 1, price: 1 }] })).json().code).toBe("stock_backdated");
    expect((await call("POST", "/v1/stock/docs", { kind: "RECEIPT", warehouse: A, account: "17", lines: [{ item: tea, qty: 1, price: 1 }] })).json().code).toBe("account_invalid");
    expect((await call("POST", "/v1/stock/docs", { kind: "TRANSFER", warehouse: A, toWarehouse: A, lines: [{ item: tea, qty: 1 }] })).json().code).toBe("transfer_same_warehouse");
    expect((await call("POST", "/v1/stock/docs", { kind: "ISSUE", warehouse: A, lines: [{ item: tea, qty: 1 }] })).json().code).toBe("reason_invalid");
    expect((await call("PUT", "/v1/stock/method", { method: "FIFO" })).json().code).toBe("stock_method_locked");
  });

  it("продажа счётом списывает себестоимость со склада счёта", async () => {
    const cp = (await call("POST", "/v1/counterparties", { kind: "CUSTOMER", name: "Покупатель" })).json().counterparty.id;
    const inv = await call("POST", "/v1/invoices", { kind: "SALE", counterparty: cp, date: "2026-11-10", warehouse: A, issue: true, by: "Анна", lines: [{ description: "Чай", qty: 4, price: 10, taxPercent: 20, item: tea }] });
    expect(inv.json()).toMatchObject({ ok: true });
    const t = await row(tea);
    expect(t.by_warehouse.find((w: { warehouse: string }) => w.warehouse === A).qty).toBe("11");
    expect(t.cost).toBe("39");
    const many = await call("POST", "/v1/invoices", { kind: "SALE", counterparty: cp, date: "2026-11-10", warehouse: A, issue: true, by: "Анна", lines: [{ description: "Чай", qty: 40, price: 10, item: tea }] });
    expect(many.json().code).toBe("stock_short");
  });

  it("покупка счётом на «Запасы» — приход на склад", async () => {
    const sp = (await call("POST", "/v1/counterparties", { kind: "SUPPLIER", name: "Фабрика" })).json().counterparty.id;
    const r = await call("POST", "/v1/invoices", { kind: "PURCHASE", counterparty: sp, date: "2026-11-11", warehouse: B, issue: true, by: "Анна", lines: [{ description: "Кружки", qty: 6, price: 5, taxPercent: 20, account: "17", item: cup }] });
    expect(r.statusCode).toBe(201);
    const c = await row(cup);
    expect(c.by_warehouse).toEqual([{ warehouse: B, qty: "6" }]);
    expect(c.cost).toBe("30");
  });

  it("инвентаризация: недостача и излишек", async () => {
    const r = await call("POST", "/v1/stock/docs", { kind: "COUNT", date: "2026-11-12", warehouse: A, lines: [{ item: tea, counted: 10 }] });
    expect(r.json().doc.lines[0]).toMatchObject({ qty: "-1", booked: "11", cost: "-3" });
    const r2 = await call("POST", "/v1/stock/docs", { kind: "COUNT", date: "2026-11-12", warehouse: B, lines: [{ item: cup, counted: 7 }] });
    expect(r2.json().doc.lines[0]).toMatchObject({ qty: "1", cost: "5" });
    expect((await row(cup)).qty).toBe("7");
  });

  it("сторно последнего документа — да, раньше движений — нет; книга сходится", async () => {
    const docs = (await call("GET", "/v1/stock/docs")).json().docs;
    const last = docs[0];
    expect((await call("POST", `/v1/stock/docs/${last.id}/reverse`, { reason: "ошибка пересчёта" })).statusCode).toBe(200);
    expect((await row(cup)).qty).toBe("6");
    const first = docs.at(-1);
    expect((await call("POST", `/v1/stock/docs/${first.id}/reverse`, { reason: "тест" })).json().code).toBe("stock_later_moves");
    const s = await stock();
    expect(s.inventory_book).toBe(s.total_cost);
    expect(s.without_item).toBe("0");
    const tot = await tb();
    expect(tot.debit).toBe(tot.credit);
  });

  it("FIFO у другой организации", async () => {
    await tenant("s2", "FIFO");
    const it2 = (await call("POST", "/v1/items", { name: "Мёд", uom: "kg" })).json().item.id;
    await call("POST", "/v1/stock/docs", { kind: "RECEIPT", date: "2026-11-01", account: "33", lines: [{ item: it2, qty: 10, price: 2 }] });
    await call("POST", "/v1/stock/docs", { kind: "RECEIPT", date: "2026-11-02", account: "33", lines: [{ item: it2, qty: 10, price: 4 }] });
    const r = await call("POST", "/v1/stock/docs", { kind: "ISSUE", date: "2026-11-03", reason: "sale", lines: [{ item: it2, qty: 15 }] });
    expect(r.json().doc.lines[0].cost).toBe("40");
  });
});
