import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { Dec } from "../src/core/money.js";
import { movesOf, runLots, toPost, unrealized, type CoinMove, type RawLine } from "../src/core/crypto-lots.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");

const D = (v: string | number) => new Dec(v);
const mv = (n: number, date: string, qty: string, base: string): CoinMove => ({ entryId: `e${n}`, number: n, date, qty: D(qty), base: D(base) });

describe("партии монет — чистые правила", () => {
  const moves = [
    mv(1, "2026-11-01", "1", "100"),
    mv(2, "2026-11-05", "1", "200"),
    mv(3, "2026-11-10", "-0.001", "-0.15"), // перевод между своими с комиссией сети
    mv(4, "2026-11-20", "-1", "-300"),
  ];

  it("FIFO: выбытие берёт старые партии, остаток — у новой", () => {
    const b = runLots(moves, "FIFO", 2);
    expect(b.disposals.map((d) => [d.cost.toString(), d.result.toString()])).toEqual([["0.1", "0.05"], ["100.1", "199.9"]]);
    expect(b.lots).toHaveLength(1);
    expect(b.held.toString()).toBe("0.999");
    expect(b.lotCost.toString()).toBe("199.8");
    expect(b.short.isZero()).toBe(true);
  });

  it("средняя: один пул, цена размазана", () => {
    const b = runLots(moves, "AVERAGE", 2);
    // 2 BTC за 300 → 0,001 стоит 0,15; затем 1 из 1,999 стоит 150
    expect(b.disposals.map((d) => d.cost.toString())).toEqual(["0.15", "150"]);
    expect(b.lotCost.toString()).toBe("149.85");
  });

  it("последняя часть партии забирает остаток стоимости без хвоста округления", () => {
    const b = runLots([mv(1, "2026-11-01", "3", "100"), mv(2, "2026-11-02", "-1", "-1"), mv(3, "2026-11-03", "-1", "-1"), mv(4, "2026-11-04", "-1", "-1")], "FIFO", 2);
    expect(b.disposals.map((d) => d.cost.toString())).toEqual(["33.33", "33.34", "33.33"]);
    expect(b.lotCost.isZero()).toBe(true);
  });

  it("продано больше купленного — недостача партий названа, а не выдумана", () => {
    const b = runLots([mv(1, "2026-11-01", "1", "100"), mv(2, "2026-11-02", "-1.5", "-180")], "FIFO", 2);
    expect(b.short.toString()).toBe("0.5");
    expect(b.disposals[0].cost.toString()).toBe("100");
  });

  it("перевод между своими кошельками без комиссии партий не трогает", () => {
    const b = runLots([mv(1, "2026-11-01", "1", "100"), mv(2, "2026-11-02", "0", "0")], "FIFO", 2);
    expect(b.disposals).toHaveLength(0);
    expect(b.lotCost.toString()).toBe("100");
  });

  it("проводка и её сторно уходят парой; сторно позже даты ещё не случилось", () => {
    const l = (entryId: string, number: number, date: string, side: "D" | "C", amount: string, base: string, extra: Partial<RawLine> = {}): RawLine =>
      ({ entryId, number, date, side, amount: D(amount), baseAmount: D(base), reversedOn: null, isReversal: false, ...extra });
    const lines = [
      l("a", 1, "2026-11-01", "D", "1", "100"),
      l("b", 2, "2026-11-02", "D", "1", "999", { reversedOn: "2026-11-10" }),
      l("c", 3, "2026-11-10", "C", "1", "999", { isReversal: true }),
    ];
    expect(movesOf(lines, "2026-11-30").map((m) => m.entryId)).toEqual(["a"]);
    expect(movesOf(lines, "2026-11-05").map((m) => m.entryId)).toEqual(["a", "b"]);
  });

  it("что провести и нереализованная разница", () => {
    expect(toPost(D("199.8"), D("-0.15"), D(0)).toString()).toBe("199.95");
    expect(unrealized(D("0.999"), D("199.8"), D(250), 2)?.diff.toString()).toBe("49.95");
    expect(unrealized(D(0), D(0), D(250), 2)).toBeNull();
    expect(unrealized(D(1), D(1), null, 2)).toBeNull();
  });
});

describe("криптоучёт через API", () => {
  const db = makeDb(url);
  const ADMIN = "c".repeat(48);
  const app = buildApp({ db, adminKey: ADMIN });
  let h: Record<string, string>;
  const call = (method: string, path: string, payload?: unknown) => app.inject({ method: method as "GET", url: path, headers: h, payload: payload as object });
  let a: string, b: string, bank: string;

  const entry = (date: string, lines: object[]) => call("POST", "/v1/entries", { date, lines });

  beforeAll(async () => {
    await purgeTenants(db, { source: "crypto-test" });
    const pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "t", source: "crypto-test" } })).json().key;
    const t = (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId: "c1", name: "Обменник", country: "AT", baseCurrency: "EUR", profiles: ["trade"], locale: "ru" } })).json().tenant;
    const k = (await app.inject({ method: "POST", url: `/v1/tenants/${t.id}/keys`, headers: { authorization: `Bearer ${pk}` }, payload: { name: "k" } })).json().key;
    h = { authorization: `Bearer ${k}` };
    expect((await call("POST", "/v1/assets", { code: "BTC", name: "Bitcoin", network: "bitcoin", decimals: 8 })).statusCode).toBe(201);
    a = (await call("POST", "/v1/money-accounts", { kind: "CRYPTO_WALLET", name: "Кошелёк A", unit: "BTC" })).json().money_account.id;
    b = (await call("POST", "/v1/money-accounts", { kind: "CRYPTO_WALLET", name: "Кошелёк B", unit: "BTC" })).json().money_account.id;
    bank = (await call("POST", "/v1/money-accounts", { kind: "BANK", name: "Банк", unit: "EUR" })).json().money_account.id;
    for (const [date, lines] of [
      ["2026-11-01", [{ moneyAccount: a, side: "D", amount: "1", baseAmount: "100" }, { moneyAccount: bank, side: "C", amount: "100" }]],
      ["2026-11-05", [{ moneyAccount: a, side: "D", amount: "1", baseAmount: "200" }, { moneyAccount: bank, side: "C", amount: "200" }]],
      ["2026-11-10", [{ moneyAccount: a, side: "C", amount: "0.501", baseAmount: "75.15" }, { moneyAccount: b, side: "D", amount: "0.5", baseAmount: "75" }, { accountKey: "network_fees", side: "D", amount: "0.15" }]],
      ["2026-11-20", [{ moneyAccount: a, side: "C", amount: "1", baseAmount: "300" }, { moneyAccount: bank, side: "D", amount: "300" }]],
    ] as const) expect((await entry(date, lines as unknown as object[])).statusCode).toBe(201);
    await call("PUT", "/v1/rates", { rates: [{ date: "2026-11-30", unit: "BTC", rate: "250", source: "test" }] });
  });
  afterAll(async () => { await purgeTenants(db, { source: "crypto-test" }); await app.close(); await db.$disconnect(); });

  it("книга на дату: партии, кошельки, что провести, нереализованная разница", async () => {
    const r = (await call("GET", "/v1/crypto/book?date=2026-11-30")).json();
    expect(r.method).toBe("FIFO");
    const btc = r.coins[0];
    expect(btc.held).toBe("0.999");
    expect(btc.lot_cost).toBe("199.8");
    expect(btc.to_post).toBe("199.95");
    expect(btc.realized).toBe("199.95");
    expect(btc.unrealized).toBe("49.95");
    expect(btc.wallets.map((w: { qty: string }) => w.qty)).toEqual(["0.499", "0.5"]);
  });

  it("проводка результата: поправка против дохода, повтор — нечего проводить", async () => {
    const r = await call("POST", "/v1/crypto/results", { date: "2026-11-30", by: "Анна" });
    expect(r.statusCode).toBe(201);
    expect(r.json().posted).toEqual([expect.objectContaining({ unit: "BTC", amount: "199.95" })]);
    const again = await call("POST", "/v1/crypto/results", { date: "2026-11-30", by: "Анна" });
    expect(again.statusCode).toBe(200);
    expect(again.json().posted).toEqual([]);
    const btc = (await call("GET", "/v1/crypto/book?date=2026-11-30")).json().coins[0];
    expect(btc.to_post).toBe("0");
    expect(btc.book).toBe("199.8");
    const tb = (await call("GET", "/v1/reports/trial-balance?from=2026-11-01&to=2026-11-30")).json();
    const gain = tb.accounts.find((x: { system_key: string }) => x.system_key === "crypto_gain");
    expect(gain).toBeTruthy();
  });

  it("метод заперт после первой поправки", async () => {
    expect((await call("PUT", "/v1/crypto/method", { method: "AVERAGE" })).json().code).toBe("method_locked");
  });

  it("продано больше купленного — монета не проводится, причина названа", async () => {
    expect((await entry("2026-12-01", [{ moneyAccount: a, side: "C", amount: "2", baseAmount: "500" }, { moneyAccount: bank, side: "D", amount: "500" }])).statusCode).toBe(201);
    const r = (await call("POST", "/v1/crypto/results", { date: "2026-12-01" })).json();
    expect(r.short).toEqual(["BTC"]);
    expect(r.posted).toEqual([]);
  });

  it("сторно поправки гасит её само — к проведению снова то же", async () => {
    const list = (await call("GET", "/v1/entries?from=2026-11-30&to=2026-11-30")).json();
    const res = list.entries.find((e: { doc_ref: { kind?: string } | null }) => e.doc_ref?.kind === "crypto_result");
    expect((await call("POST", `/v1/entries/${res.id}/reverse`, { date: "2026-11-30" })).statusCode).toBe(201);
    expect((await call("GET", "/v1/crypto/book?date=2026-11-30")).json().coins[0].to_post).toBe("199.95");
  });
});
