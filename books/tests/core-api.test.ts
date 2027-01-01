import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "b".repeat(48);
const app = buildApp({ db, adminKey: ADMIN });

async function wipe() {
  await db.auditEvent.deleteMany();
  await db.apiKey.deleteMany();
  await purgeTenants(db, {});
}

let h: Record<string, string>;
let pk: string, tenantId: string;
const call = (method: string, path: string, payload?: unknown) =>
  app.inject({ method: method as "GET", url: path, headers: h, payload: payload as object });

beforeAll(async () => {
  await wipe();
  pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "t", source: "core-test" } })).json().key;
  const t = (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId: "c1", name: "Лавка", country: "AT", baseCurrency: "EUR", profiles: ["trade"], locale: "ru" } })).json().tenant;
  tenantId = t.id;
  const k = (await app.inject({ method: "POST", url: `/v1/tenants/${t.id}/keys`, headers: { authorization: `Bearer ${pk}` }, payload: { name: "k" } })).json().key;
  h = { authorization: `Bearer ${k}` };
});
afterAll(async () => { await wipe(); await app.close(); await db.$disconnect(); });

describe("ядро учёта", () => {
  let branch: string, point: string, desk: string, cashAcc: string, wallet: string;

  it("план счетов заведён при создании и на языке организации", async () => {
    const r = (await call("GET", "/v1/accounts")).json();
    expect(r.accounts.find((a: { code: string }) => a.code === "41").name).toBe("Выручка");
    expect((await call("POST", "/v1/accounts/template")).json().created).toBe(0);
  });

  it("структура: филиал → точка → касса; точку нельзя повесить на кассу", async () => {
    branch = (await call("POST", "/v1/dimensions", { kind: "BRANCH", code: "VIE", name: "Вена" })).json().dimension.id;
    point = (await call("POST", "/v1/dimensions", { kind: "POINT", code: "P1", name: "Магазин", parent: branch })).json().dimension.id;
    desk = (await call("POST", "/v1/dimensions", { kind: "CASH_DESK", code: "K1", name: "Касса 1", parent: point })).json().dimension.id;
    expect((await call("POST", "/v1/dimensions", { kind: "POINT", code: "P2", name: "x", parent: desk })).json().code).toBe("parent_kind_invalid");
  });

  it("денежные счета: касса в евро и криптокошелёк получают свой счёт плана", async () => {
    expect((await call("POST", "/v1/money-accounts", { kind: "CRYPTO_WALLET", name: "BTC", unit: "BTC" })).json().code).toBe("unit_unknown");
    expect((await call("POST", "/v1/assets", { code: "USD", name: "x", network: "x", decimals: 2 })).json().code).toBe("asset_code_is_fiat");
    expect((await call("POST", "/v1/assets", { code: "BTC", name: "Bitcoin", network: "bitcoin", decimals: 8 })).statusCode).toBe(201);
    const c = (await call("POST", "/v1/money-accounts", { kind: "CASH", name: "Касса 1", unit: "EUR", dimension: desk })).json().money_account;
    cashAcc = c.id;
    expect(c.account).toBe("11.01");
    const w = (await call("POST", "/v1/money-accounts", { kind: "CRYPTO_WALLET", name: "Горячий BTC", unit: "BTC", address: "bc1qexampleaddress0000" })).json().money_account;
    wallet = w.id;
    expect(w.account).toBe("14.01");
    expect((await call("POST", "/v1/money-accounts", { kind: "BANK", name: "x", unit: "BTC" })).json().code).toBe("bank_needs_fiat");
  });

  it("номенклатура понимает паспорт", async () => {
    expect((await call("POST", "/v1/items", { name: "Чай", uom: "pcs", gtin: "4006381333932" })).json().code).toBe("gtin_invalid");
    const r = await call("POST", "/v1/items", { name: "Чай", uom: "pcs", trientesId: "TRP-0000042-2", gtin: "4006381333931", tcc: "G01.001.002", gpc: "5020 2700", hs: "090210" });
    expect(r.statusCode).toBe(201);
    expect(r.json().item).toMatchObject({ trientesId: "TRP-0000042-2", gpc: "50202700" });
  });

  it("продажа за наличные в кассе: аналитики кассы с предками", async () => {
    const r = await call("POST", "/v1/entries", {
      date: "2026-12-10", memo: "Чек 1", externalId: "sale-1", dimensions: [desk],
      lines: [{ moneyAccount: cashAcc, side: "D", amount: "24.00" }, { account: "41", side: "C", amount: "20.00" }, { account: "22", side: "C", amount: "4.00" }],
    });
    expect(r.statusCode).toBe(201);
    const e = r.json().entry;
    expect(e.number).toBe(1);
    expect(e.lines[0].dimensions.map((d: { kind: string }) => d.kind).sort()).toEqual(["BRANCH", "CASH_DESK", "POINT"]);
    const again = await call("POST", "/v1/entries", {
      date: "2026-12-10", memo: "Чек 1", externalId: "sale-1", dimensions: [desk],
      lines: [{ moneyAccount: cashAcc, side: "D", amount: "24.00" }, { account: "41", side: "C", amount: "20.00" }, { account: "22", side: "C", amount: "4.00" }],
    });
    expect(again.json()).toMatchObject({ created: false });
    expect((await call("POST", "/v1/entries", { date: "2026-12-10", externalId: "sale-1", lines: [] })).json().code).toBe("external_id_conflict");
  });

  it("оплата монетой: без курса — отказ, с курсом на дату — оценка в евро", async () => {
    const body = { date: "2026-12-11", lines: [{ moneyAccount: wallet, side: "D", amount: "0.0013" }, { account: "41", side: "C", amount: "117.00" }] };
    expect((await call("POST", "/v1/entries", body)).json()).toMatchObject({ code: "rate_missing", line: 1, detail: "BTC" });
    expect((await call("PUT", "/v1/rates", { rates: [{ date: "2026-12-11", unit: "BTC", rate: "90000", source: "manual" }] })).json().saved).toBe(1);
    const r = (await call("POST", "/v1/entries", body)).json();
    expect(r.entry.lines[0]).toMatchObject({ unit: "BTC", base_amount: "117", rate: "90000" });
  });

  it("несбалансированная проводка не пишется", async () => {
    const r = (await call("POST", "/v1/entries", { date: "2026-12-12", lines: [{ account: "16", side: "D", amount: "10" }, { account: "41", side: "C", amount: "9" }] })).json();
    expect(r).toMatchObject({ code: "unbalanced", detail: "1" });
  });

  it("ведомость по филиалу, сторно, закрытый месяц", async () => {
    const tb = (await call("GET", `/v1/reports/trial-balance?from=2026-12-01&to=2026-12-31&dimension=${branch}`)).json();
    const sales = tb.accounts.find((a: { code: string }) => a.code === "41");
    expect(sales.credit).toBe("20");
    expect(tb.accounts.find((a: { code: string }) => a.code === "14.01")).toBeUndefined();
    const all = (await call("GET", "/v1/reports/trial-balance?from=2026-12-01&to=2026-12-31")).json();
    expect(all.totals.debit).toBe(all.totals.credit);
    expect(all.accounts.find((a: { code: string }) => a.code === "1").closing).toBe("141");

    const list = (await call("GET", "/v1/entries?limit=10")).json().entries;
    const first = list.find((e: { number: number }) => e.number === 1);
    const st = await call("POST", `/v1/entries/${first.id}/reverse`, { date: "2026-12-12" });
    expect(st.statusCode).toBe(201);
    expect(st.json().entry.lines[0].side).toBe("C");
    expect((await call("POST", `/v1/entries/${first.id}/reverse`, { date: "2026-12-12" })).json().code).toBe("already_reversed");

    const ma = (await call("GET", "/v1/money-accounts")).json().money_accounts;
    expect(ma.find((m: { id: string }) => m.id === cashAcc).balance).toBe("0");
    expect(ma.find((m: { id: string }) => m.id === wallet).balance).toBe("0.0013");

    expect((await call("POST", "/v1/periods/2026-11/close")).json().ok).toBe(true);
    expect((await call("POST", "/v1/entries", { date: "2026-11-30", lines: [{ account: "16", side: "D", amount: "1" }, { account: "41", side: "C", amount: "1" }] })).json().code).toBe("period_closed");
    expect((await call("POST", "/v1/periods/2026-11/reopen", { reason: "ok" })).json().code).toBe("reason_required");
    expect((await call("POST", "/v1/periods/2026-11/reopen", { reason: "правка консультанта" })).json().ok).toBe(true);
  });

  it("точка, отнесённая к филиалу позже, входит в отчёт филиала прошлыми проводками (KU)", async () => {
    const lone = (await call("POST", "/v1/dimensions", { kind: "POINT", code: "tp-x", name: "Киоск" })).json().dimension.id;
    expect((await call("POST", "/v1/entries", {
      date: "2026-12-13", memo: "Киоск", dimensions: [lone],
      lines: [{ account: "16", side: "D", amount: "7" }, { account: "41", side: "C", amount: "7" }],
    })).statusCode).toBe(201);
    const q = `/v1/reports/trial-balance?from=2026-12-13&to=2026-12-13&dimension=${branch}`;
    const sales = (r: { accounts: { code: string; credit: string }[] }) => r.accounts.find((a) => a.code === "41")?.credit;
    expect(sales((await call("GET", q)).json())).toBeUndefined();
    expect((await call("PATCH", `/v1/dimensions/${lone}`, { parent: desk })).json().code).toBe("parent_kind_invalid");
    expect((await call("PATCH", `/v1/dimensions/${branch}`, { parent: lone })).json().code).toBe("parent_kind_invalid");
    expect((await call("PATCH", `/v1/dimensions/${lone}`, { parent: branch })).json()).toEqual({ ok: true });
    expect(sales((await call("GET", q)).json())).toBe("7");
    expect((await call("GET", "/v1/reports/trial-balance?from=2026-12-01&to=2026-12-31&dimension=nope")).json().code).toBe("dimension_unknown");
  });

  it("валюта учёта заперта после первой проводки, архив только с нулём", async () => {
    expect((await call("PATCH", "/v1/me/settings", { baseCurrency: "USD" })).json().code).toBe("base_currency_locked");
    expect((await call("PATCH", "/v1/me/settings", { baseCurrency: "XYZ" })).json().code).toBe("currency_invalid");
    expect((await call("PATCH", `/v1/money-accounts/${wallet}`, { archived: true })).json().code).toBe("balance_not_zero");
    const arch = (await call("PATCH", `/v1/money-accounts/${cashAcc}`, { archived: true })).json(); expect(arch).toEqual({ ok: true });
  });
});

describe("платформа ведёт учёт своих организаций", () => {
  const as = (tenant: string, method: string, path: string, payload?: unknown) =>
    app.inject({ method: method as "GET", url: path, headers: { authorization: `Bearer ${pk}`, "x-books-tenant": tenant }, payload: payload as object });

  it("ключ платформы с заголовком организации проводит по ключам плана", async () => {
    const r = await as(tenantId, "POST", "/v1/entries", {
      date: "2026-12-12", externalId: "hj:sale:x",
      lines: [{ accountKey: "receivables", side: "D", amount: "12" }, { accountKey: "sales", side: "C", amount: "10" }, { accountKey: "vat_output", side: "C", amount: "2" }],
    });
    expect(r.statusCode).toBe(201);
    expect(r.json().entry.lines.map((l: { account: string }) => l.account)).toEqual(["16", "41", "22"]);
    const tb = (await as(tenantId, "GET", "/v1/reports/trial-balance?from=2026-12-12&to=2026-12-12")).json();
    expect(tb.accounts.find((a: { system_key: string }) => a.system_key === "sales").credit).toBe("10");
  });

  it("неизвестный ключ и ключ вместе с кодом — отказ словами", async () => {
    const bad = await as(tenantId, "POST", "/v1/entries", { date: "2026-12-12", lines: [{ accountKey: "nope", side: "D", amount: "1" }, { accountKey: "sales", side: "C", amount: "1" }] });
    expect(bad.json()).toMatchObject({ code: "account_key_unknown", line: 1 });
    const both = await as(tenantId, "POST", "/v1/entries", { date: "2026-12-12", lines: [{ accountKey: "sales", account: "41", side: "D", amount: "1" }, { accountKey: "sales", side: "C", amount: "1" }] });
    expect(both.json().code).toBe("account_and_key");
  });

  it("чужая и выдуманная организация отвечают одинаково", async () => {
    const other = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "o", source: "other-src" } })).json().key;
    const r = await app.inject({ method: "GET", url: "/v1/me", headers: { authorization: `Bearer ${other}`, "x-books-tenant": tenantId } });
    expect(r.statusCode).toBe(404);
    expect((await as("nope", "GET", "/v1/me")).statusCode).toBe(404);
    expect((await as(tenantId, "GET", "/v1/me")).json().tenant.id).toBe(tenantId);
  });
});
