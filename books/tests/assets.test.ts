import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { Dec } from "../src/core/money.js";
import { cumulativeDue, disposeLines, dueFor, firstMonth, lastMonth, monthEnd, monthlyAmount, scheduleRows } from "../src/core/asset-rules.js";
import { depreciationDate } from "../src/core/fixed-assets.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "d".repeat(48);
const app = buildApp({ db, adminKey: ADMIN });
let h: Record<string, string>;
const call = (method: string, path: string, payload?: unknown) =>
  app.inject({ method: method as "GET", url: path, headers: h, payload: payload as object });

const sch = { cost: new Dec(1200), salvage: new Dec(0), lifeMonths: 36, inServiceOn: "2026-03-15" };

describe("правила амортизации", () => {
  it("начисление с месяца после ввода, последний месяц дотягивает до базы", () => {
    expect(firstMonth(sch)).toBe("2026-04");
    expect(lastMonth(sch)).toBe("2029-03");
    expect(cumulativeDue(sch, "2026-03", 2).toString()).toBe("0");
    expect(cumulativeDue(sch, "2026-04", 2).toString()).toBe("33.33");
    expect(cumulativeDue(sch, "2026-05", 2).toString()).toBe("66.67");
    expect(cumulativeDue(sch, "2029-03", 2).toString()).toBe("1200");
    expect(cumulativeDue(sch, "2031-01", 2).toString()).toBe("1200");
    expect(monthlyAmount(sch, 2).toString()).toBe("33.33");
    const rows = scheduleRows(sch, 2);
    expect(rows).toHaveLength(36);
    expect(rows.reduce((a, r) => a.plus(r.amount), new Dec(0)).toString()).toBe("1200");
    expect(rows.at(-1)!.net.toString()).toBe("0");
  });
  it("ликвидационная стоимость не амортизируется, пропуск досчитывается, лишнего нет", () => {
    const s2 = { ...sch, salvage: new Dec(200), lifeMonths: 10 };
    expect(cumulativeDue(s2, "2027-01", 2).toString()).toBe("1000");
    expect(dueFor(sch, "2026-06", new Dec("33.33"), 2).toString()).toBe("66.67");
    expect(dueFor(sch, "2026-04", new Dec("100"), 2).toString()).toBe("0");
  });
  it("выбытие: досчёт, накопленная против стоимости, остаточная в прочие расходы", () => {
    const l = disposeLines(new Dec(1200), new Dec(100), new Dec(50), "m").map((x) => `${x.side}:${x.accountKey}:${x.amount}`);
    expect(l).toEqual(["D:depreciation_exp:50", "C:depreciation_acc:50", "D:depreciation_acc:150", "D:other_exp:1050", "C:fixed_assets:1200"]);
    expect(disposeLines(new Dec(10), new Dec(10), new Dec(0), "m").map((x) => x.accountKey)).toEqual(["depreciation_acc", "fixed_assets"]);
  });
  it("дата начисления — конец месяца, но не будущее", () => {
    expect(monthEnd("2028-02")).toBe("2028-02-29");
    expect(depreciationDate("2026-11", "2026-12-31")).toBe("2026-11-30");
    expect(depreciationDate("2026-12", "2026-12-20")).toBe("2026-12-20");
  });
});

async function wipe() { await purgeTenants(db, { source: "asset-test" }); }

beforeAll(async () => {
  await wipe();
  const pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "t", source: "asset-test" } })).json().key;
  const t = (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId: "a1", name: "Мастерская", country: "AT", baseCurrency: "EUR", profiles: ["services"], locale: "ru" } })).json().tenant;
  const k = (await app.inject({ method: "POST", url: `/v1/tenants/${t.id}/keys`, headers: { authorization: `Bearer ${pk}` }, payload: { name: "k" } })).json().key;
  h = { authorization: `Bearer ${k}` };
});
afterAll(async () => { await wipe(); await app.close(); await db.$disconnect(); });

describe("основные средства по API", () => {
  let id = "";
  const totals = async () => (await call("GET", "/v1/reports/trial-balance?from=2020-01-01&to=2026-12-31")).json().totals as { debit: string; credit: string };
  it("отказы словами", async () => {
    const base = { name: "Станок", acquiredOn: "2026-01-10", cost: "1200", lifeMonths: 36 };
    expect((await call("POST", "/v1/fixed-assets", { ...base, cost: "0" })).json().code).toBe("cost_invalid");
    expect((await call("POST", "/v1/fixed-assets", { ...base, lifeMonths: 0 })).json().code).toBe("life_invalid");
    expect((await call("POST", "/v1/fixed-assets", { ...base, salvage: "1200" })).json().code).toBe("salvage_invalid");
    expect((await call("POST", "/v1/fixed-assets", { ...base, inServiceOn: "2025-12-01" })).json().code).toBe("in_service_before_acquired");
    expect((await call("POST", "/v1/fixed-assets", { ...base, priorDepreciation: "10" })).json().code).toBe("prior_needs_credit");
    expect((await call("POST", "/v1/fixed-assets", { ...base, creditAccount: "18" })).json().code).toBe("credit_account_invalid");
  });
  it("поступление проводкой, начисление, повтор, досчёт пропуска", async () => {
    const r = await call("POST", "/v1/fixed-assets", { name: "Станок", acquiredOn: "2026-01-10", cost: "1200", lifeMonths: 36, creditAccount: "21", by: "Анна" });
    expect(r.statusCode).toBe(201);
    const a = r.json().fixed_asset;
    id = a.id;
    expect(a.number).toBe(1);
    expect(a.first_month).toBe("2026-02");
    expect(a.acquisition_entry).toBeTruthy();
    expect((await call("POST", "/v1/depreciation", { month: "2027-01" })).json().code).toBe("month_future");
    const run = (await call("POST", "/v1/depreciation", { month: "2026-02" })).json();
    expect(run.posted).toBe(1);
    expect(run.total).toBe("33.33");
    expect((await call("POST", "/v1/depreciation", { month: "2026-02" })).json().posted).toBe(0);
    const run2 = (await call("POST", "/v1/depreciation", { month: "2026-05" })).json();
    expect(run2.total).toBe("100");
    const v = (await call("GET", `/v1/fixed-assets/${id}`)).json().fixed_asset;
    expect(v.accumulated).toBe("133.33");
    expect(v.net).toBe("1066.67");
    const list = (await call("GET", "/v1/fixed-assets")).json();
    expect(list.book_check.costDiff).toBe("0");
    expect(list.book_check.accDiff).toBe("0");
  });
  it("выбытие досчитывает амортизацию и списывает остаточную", async () => {
    expect((await call("POST", `/v1/fixed-assets/${id}/dispose`, { date: "2026-04-10" })).json().code).toBe("depreciated_after");
    const r = (await call("POST", `/v1/fixed-assets/${id}/dispose`, { date: "2026-07-15", note: "продан" })).json();
    expect(r.fixed_asset.status).toBe("DISPOSED");
    expect(r.fixed_asset.accumulated).toBe("200");
    expect(r.fixed_asset.net).toBe("1000");
    expect((await call("POST", `/v1/fixed-assets/${id}/dispose`, { date: "2026-08-01" })).json().code).toBe("already_disposed");
    expect((await call("POST", "/v1/depreciation", { month: "2026-08" })).json().posted).toBe(0);
    const list = (await call("GET", "/v1/fixed-assets")).json();
    expect(list.book_check.costBook).toBe("0");
    expect(list.book_check.accBook).toBe("0");
    const tb = await totals();
    expect(tb.debit).toBe(tb.credit);
  });
  it("перенос старого средства с накопленной амортизацией на вводные остатки", async () => {
    const r = (await call("POST", "/v1/fixed-assets", {
      name: "Фургон", acquiredOn: "2024-01-05", inServiceOn: "2024-01-05", bookedOn: "2026-01-01",
      cost: "24000", lifeMonths: 96, priorDepreciation: "5750", creditAccount: "33",
    })).json();
    expect(r.ok).toBe(true);
    expect(r.fixed_asset.accumulated).toBe("5750");
    // к концу 2025-12 по графику должно быть 23 месяца × 250 = 5750 — досчитывать нечего
    expect((await call("POST", "/v1/depreciation", { month: "2025-12" })).json().total).toBe("0");
    expect((await call("POST", "/v1/depreciation", { month: "2026-01" })).json().total).toBe("250");
    const list = (await call("GET", "/v1/fixed-assets")).json();
    expect(list.book_check.costDiff).toBe("0");
    expect(list.book_check.accDiff).toBe("0");
  });
});
