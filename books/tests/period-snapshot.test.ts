import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { changedSince, monthsOf, pickPeriodSnapshot, readRulesSnapshot, SNAPSHOT_V, type RulesSnapshot } from "../src/country/snapshot.js";

const snap = (over: Partial<RulesSnapshot> = {}): RulesSnapshot => ({
  v: SNAPSHOT_V, takenAt: "2027-01-01T10:00:00.000Z", country: "AT", pack: null,
  rules: { vat_filing_period: { value: "quarterly", from: "pack" } }, dueNote: null,
  taxCodes: [{ code: "N20", kind: "STANDARD", direction: "BOTH", rate: 20, name: { en: "20" }, from_: "pack", disabled: false, overridesPack: false }],
  returnForm: null, returnFormVerified: false, ...over,
});

describe("снимок правил — чистые правила", () => {
  it("месяцы периода, через год", () => {
    expect(monthsOf("2026-11-01", "2027-01-31")).toEqual(["2026-11", "2026-12", "2027-01"]);
    expect(monthsOf("2026-12-01", "2026-12-31")).toEqual(["2026-12"]);
  });

  it("снимок периода — только если закрыт каждый месяц, берётся последний", () => {
    const a = snap({ takenAt: "2026-11-05T00:00:00.000Z" }), b = snap({ takenAt: "2026-12-05T00:00:00.000Z" });
    const rows = new Map<string, { closedAt: Date | null; rulesSnapshot: unknown }>([["2026-11", { closedAt: new Date(), rulesSnapshot: a }], ["2026-12", { closedAt: new Date(), rulesSnapshot: b }]]);
    expect(pickPeriodSnapshot(["2026-11", "2026-12"], rows)?.takenAt).toBe(b.takenAt);
    expect(pickPeriodSnapshot(["2026-10", "2026-11", "2026-12"], rows)).toBeNull();
    rows.set("2026-12", { closedAt: null, rulesSnapshot: b });
    expect(pickPeriodSnapshot(["2026-11", "2026-12"], rows)).toBeNull();
    // Закрытый месяц без снимка (закрыт до слайса) — снимка периода нет, правила нынешние.
    rows.set("2026-12", { closedAt: new Date(), rulesSnapshot: null });
    expect(pickPeriodSnapshot(["2026-11", "2026-12"], rows)).toBeNull();
  });

  it("строгое чтение и «изменилось с тех пор»", () => {
    expect(readRulesSnapshot({ v: 2 })).toBeNull();
    expect(readRulesSnapshot("x")).toBeNull();
    const s = readRulesSnapshot(JSON.parse(JSON.stringify(snap())))!;
    expect(s.rules.vat_filing_period.value).toBe("quarterly");
    expect(changedSince(s, { vat_filing_period: "quarterly" }, s.taxCodes)).toBe(false);
    expect(changedSince(s, { vat_filing_period: "monthly" }, s.taxCodes)).toBe(true);
    // Порядок ключей (JSONB переставляет) изменением не считается.
    const r = snap({ rules: { vat_rates: { value: [{ rate: 20, note: "n" }], from: "pack" } } });
    expect(changedSince(r, { vat_rates: [{ note: "n", rate: 20 }] }, r.taxCodes)).toBe(false);
    expect(changedSince(s, { vat_filing_period: "quarterly", small_invoice_limit: 400 }, s.taxCodes)).toBe(true);
    expect(changedSince(s, { vat_filing_period: "quarterly" }, [{ ...s.taxCodes[0], rate: 19 }])).toBe(true);
    expect(changedSince(s, { vat_filing_period: "quarterly" }, [{ ...s.taxCodes[0], disabled: true }])).toBe(true);
  });
});

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "s".repeat(48);
const A = { authorization: `Bearer ${ADMIN}` };
const app = buildApp({ db, adminKey: ADMIN });
let pk = "";

beforeAll(async () => {
  await purgeTenants(db, { source: "snap-test" });
  await db.countryPack.deleteMany({});
  await app.inject({ method: "POST", url: "/admin/country-packs/seed", headers: A });
  pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: A, payload: { name: "t", source: "snap-test" } })).json().key;
});
afterAll(async () => { await purgeTenants(db, { source: "snap-test" }); await db.countryPack.deleteMany({}); await app.close(); await db.$disconnect(); });

describe("закрытый месяц читает правила на день закрытия", () => {
  it("правка формы и кодов после закрытия декларацию закрытого месяца не меняет; открытие — меняет", async () => {
    const t = (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId: "at1", name: "at1", country: "AT", baseCurrency: "EUR", profiles: ["trade"], locale: "ru" } })).json().tenant;
    const k = (await app.inject({ method: "POST", url: `/v1/tenants/${t.id}/keys`, headers: { authorization: `Bearer ${pk}` }, payload: { name: "k" } })).json().key;
    const call = (method: string, path: string, payload?: unknown) => app.inject({ method: method as "GET", url: path, headers: { authorization: `Bearer ${k}` }, payload: payload as object });
    expect((await call("POST", "/v1/entries", { date: "2026-12-03", lines: [
      { accountKey: "receivables", side: "D", amount: "120" }, { accountKey: "sales", side: "C", amount: "100" },
      { accountKey: "vat_output", side: "C", amount: "20", taxCode: "N20", taxBase: "100" }] })).json().ok).toBe(true);

    const open = (await call("GET", "/v1/reports/vat-return?period=2026-12")).json();
    expect(open.form.key).toBe("U30");
    expect(open.rules_at).toBeNull();
    const closed = (await call("POST", "/v1/periods/2026-12/close", { force: true })).json();
    expect(closed.ok).toBe(true);

    // Платформа меняет форму Австрии — закрытый декабрь считается по прежней.
    const form = { key: "ATX", version: "2", sections: [{ name: { en: "X" }, boxes: [{ id: "1", name: { en: "Tax" }, tax: [{ code: "N20", dir: "output", part: "tax" }], result: true }] }] };
    expect((await app.inject({ method: "PUT", url: "/admin/country-packs/AT/return-form", headers: A, payload: { form } })).json().ok).toBe(true);
    // Своё правило организации тоже не переписывает закрытый месяц.
    expect((await call("PUT", "/v1/country-rules/vat_filing_period", { text: "monthly" })).json().ok).toBe(true);

    const r = (await call("GET", "/v1/reports/vat-return?period=2026-12")).json();
    expect(r.form.key).toBe("U30");
    expect(r.rules_at).toEqual(expect.any(String));
    const v = (await call("GET", "/v1/reports/vat?period=2026-12")).json();
    expect(v.filing_kind).toBe("quarter");
    expect(v.rules_at).toEqual(expect.any(String));
    // Квартал, где октябрь и ноябрь не закрыты, — правила нынешние.
    expect((await call("GET", "/v1/reports/vat-return?period=2026-Q4")).json()).toMatchObject({ rules_at: null, form: { key: "ATX" } });

    expect((await call("POST", "/v1/periods/2026-12/reopen", { reason: "пересчитать по новой форме" })).json().ok).toBe(true);
    const after = (await call("GET", "/v1/reports/vat-return?period=2026-12")).json();
    expect(after.form.key).toBe("ATX");
    expect(after.rules_at).toBeNull();
    expect((await db.period.findUnique({ where: { tenantId_month: { tenantId: t.id, month: "2026-12" } } }))?.rulesSnapshot).toBeNull();
  });
});
