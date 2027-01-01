import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { trialBalance } from "../src/core/routes.js";
import { yearCloseLines } from "../src/core/year-close.js";
import { runAutoDepreciationSweep } from "../src/core/fixed-assets.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "y".repeat(48);
const app = buildApp({ db, adminKey: ADMIN, publicBase: "/books" });
let h: Record<string, string>;
let tenantId = "";
const call = (method: string, path: string, payload?: unknown) =>
  app.inject({ method: method as "GET", url: path, headers: h, payload: payload as object });

describe("строки закрытия года", () => {
  const row = (code: string, type: string, debit: string, credit: string) => ({ code, type, debit, credit, postable: true });
  it("прибыль — в кредит нераспределённой, обороты обратной стороной", () => {
    const r = yearCloseLines([row("41", "INCOME", "0", "100"), row("58", "EXPENSE", "30", "0"), row("12", "ASSET", "70", "0")], "32");
    expect(r.lines).toEqual([
      { account: "41", side: "D", amount: "100" },
      { account: "58", side: "C", amount: "30" },
      { account: "32", side: "C", amount: "70" },
    ]);
    expect(r.result.toString()).toBe("70");
  });
  it("убыток — в дебет, нулевой год — пусто", () => {
    expect(yearCloseLines([row("58", "EXPENSE", "50", "0")], "32").lines.at(-1)).toEqual({ account: "32", side: "D", amount: "50" });
    expect(yearCloseLines([row("41", "INCOME", "10", "10")], "32").lines).toEqual([]);
  });
});

beforeAll(async () => {
  await purgeTenants(db, { source: "year-test" });
  const pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "t", source: "year-test" } })).json().key;
  tenantId = (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId: "y1", name: "Лавка", country: "AT", baseCurrency: "EUR", profiles: ["trade"], locale: "ru" } })).json().tenant.id;
  const k = (await app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/keys`, headers: { authorization: `Bearer ${pk}` }, payload: { name: "k" } })).json().key;
  h = { authorization: `Bearer ${k}` };
});
afterAll(async () => { await purgeTenants(db, { source: "year-test" }); await app.close(); await db.$disconnect(); });

describe("закрытие года по API", () => {
  it("закрывает, прибыли и убытки её не считают, баланс считает; открыть обратно", async () => {
    const bank = (await call("POST", "/v1/money-accounts", { kind: "BANK", name: "Банк", unit: "EUR" })).json().money_account.id;
    expect((await call("POST", "/v1/entries", { date: "2025-05-10", lines: [{ moneyAccount: bank, side: "D", amount: "100" }, { accountKey: "sales", side: "C", amount: "100" }] })).statusCode).toBe(201);
    expect((await call("POST", "/v1/entries", { date: "2025-06-10", lines: [{ accountKey: "other_exp", side: "D", amount: "30" }, { moneyAccount: bank, side: "C", amount: "30" }] })).statusCode).toBe(201);
    // Закрытый декабрь закрытию года не мешает.
    expect((await call("POST", "/v1/periods/2025-12/close", { force: true })).statusCode).toBe(200);
    expect((await call("POST", "/v1/years/2027/close")).json().code).toBe("year_not_ended");
    const c = await call("POST", "/v1/years/2025/close");
    expect(c.json()).toMatchObject({ ok: true, result: "70" });
    expect((await call("POST", "/v1/years/2025/close")).json().code).toBe("year_already_closed");
    expect((await call("GET", "/v1/years")).json().years).toEqual([{ year: 2026, closed: false, result: "0" }, { year: 2025, closed: true, result: "70" }]);
    const full = await trialBalance(db, tenantId, "2025-01-01", "2025-12-31");
    expect(full.accounts.find((a) => a.code === "41")?.closing).toBe("0");
    expect(full.accounts.find((a) => a.code === "32")?.closing).toBe("-70");
    const pnl = await trialBalance(db, tenantId, "2025-01-01", "2025-12-31", undefined, undefined, { excludeClosing: true });
    expect(pnl.accounts.find((a) => a.code === "41")?.credit).toBe("100");
    // Общее сторно закрытие не трогает.
    expect((await call("POST", `/v1/entries/${c.json().entry_id}/reverse`, {})).json().code).toBe("year_close_entry");
    expect((await call("POST", "/v1/years/2025/reopen", { reason: "x" })).statusCode).toBe(400);
    expect((await call("POST", "/v1/years/2025/reopen", { reason: "ошибка в марте" })).json()).toEqual({ ok: true });
    const after = await trialBalance(db, tenantId, "2025-01-01", "2025-12-31");
    expect(after.accounts.find((a) => a.code === "32")?.closing ?? "0").toBe("0");
    const pnl2 = await trialBalance(db, tenantId, "2025-01-01", "2025-12-31", undefined, undefined, { excludeClosing: true });
    expect(pnl2.accounts.find((a) => a.code === "41")?.credit).toBe("100");
    expect((await call("POST", "/v1/years/2025/close")).json()).toMatchObject({ ok: true, result: "70" });
  });

  it("амортизация по расписанию — только у включивших, закрытый месяц пропускается один раз", async () => {
    expect((await call("POST", "/v1/fixed-assets", { name: "Станок", acquiredOn: "2026-01-10", cost: "1200", lifeMonths: 12, creditAccount: "21" })).statusCode).toBe(201);
    const now = new Date("2026-05-03T10:00:00Z");
    expect((await runAutoDepreciationSweep(db, now)).checked).toBe(0);
    await db.tenant.update({ where: { id: tenantId }, data: { autoDepreciation: true } });
    const r = await runAutoDepreciationSweep(db, now);
    expect(r).toMatchObject({ month: "2026-04", checked: 1, posted: 1 });
    expect((await runAutoDepreciationSweep(db, now)).posted).toBe(0);
    expect((await call("POST", "/v1/periods/2026-05/close", { force: true })).statusCode).toBe(200);
    const june = new Date("2026-06-02T10:00:00Z");
    expect((await runAutoDepreciationSweep(db, june)).skippedClosed).toBe(1);
    await runAutoDepreciationSweep(db, june);
    expect(await db.auditEvent.count({ where: { tenantId, action: "AUTO_DEPRECIATION_SKIPPED" } })).toBe(1);
  });
});
