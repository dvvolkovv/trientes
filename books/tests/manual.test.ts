import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { manualEntryInput, manualReversible, parseFormAmount, type ManualAccount } from "../src/core/manual.js";

describe("ручная проводка — правила формы", () => {
  const acc = (code: string, unit: string | null = null, extra: Partial<ManualAccount> = {}): [string, ManualAccount] =>
    [code, { code, unit, moneyAccountId: null, postable: true, archived: false, ...extra }];
  const map = new Map([acc("53"), acc("25"), acc("33"), acc("14.01", "BTC", { moneyAccountId: "m1" }), acc("1", null, { postable: false })]);
  const row = (account: string, side: string, amount: string, value = "", memo = "") => ({ account, side, amount, value, memo });
  const o = { date: "2026-12-20", memo: "Зарплата", baseCurrency: "EUR" };

  it("суммы формы", () => {
    expect(parseFormAmount("1 234,50")).toBe("1234.50");
    expect(parseFormAmount("1,234.50")).toBe("1234.50");
    expect(parseFormAmount("1.234,50")).toBe("1234.50");
    expect(parseFormAmount("")).toBeNull();
    expect(parseFormAmount("abc")).toBeUndefined();
    expect(parseFormAmount("0")).toBeUndefined();
  });

  it("пустые ряды пропускаются, начатый ряд без счёта — отказ с номером", () => {
    const r = manualEntryInput([row("53", "D", "1000"), row("", "D", ""), row("25", "C", "1000")], map, o);
    expect("lines" in r && r.lines.length).toBe(2);
    expect(manualEntryInput([row("53", "D", "1000"), row("", "C", "5")], map, o)).toEqual({ code: "row_account_required", row: 2 });
    expect(manualEntryInput([row("1", "D", "5"), row("25", "C", "5")], map, o)).toEqual({ code: "account_group", row: 1 });
    expect(manualEntryInput([row("53", "D", "5")], map, o)).toEqual({ code: "lines_required" });
  });

  it("оценка — только у счёта в другой единице, денежный счёт идёт своим номером", () => {
    expect(manualEntryInput([row("53", "D", "5", "5"), row("25", "C", "5")], map, o)).toEqual({ code: "value_not_needed", row: 1 });
    const r = manualEntryInput([row("14.01", "D", "0.01", "900"), row("33", "C", "900")], map, o);
    if (!("lines" in r)) throw new Error("fail");
    expect(r.lines[0]).toEqual({ moneyAccount: "m1", side: "D", amount: "0.01", baseAmount: "900" });
  });

  it("вводные остатки: разница уходит на «Вводные остатки»; без оценки монеты — отказ", () => {
    const r = manualEntryInput([row("14.01", "D", "0.01", "900"), row("25", "C", "300")], map, { ...o, openingAccount: "33" });
    if (!("lines" in r)) throw new Error("fail");
    expect(r.lines[2]).toEqual({ account: "33", side: "C", amount: "600" });
    expect(r.docRef?.kind).toBe("opening");
    expect(manualEntryInput([row("14.01", "D", "0.01")], map, { ...o, openingAccount: "33" })).toEqual({ code: "opening_needs_value" });
    const even = manualEntryInput([row("53", "D", "5"), row("25", "C", "5")], map, { ...o, openingAccount: "33" });
    expect("lines" in even && even.lines.length).toBe(2);
  });

  it("сторнировать из панели можно только ручную", () => {
    expect(manualReversible({ actorKind: "PANEL_USER", reversesId: null, docRef: { kind: "manual" } })).toBe(true);
    expect(manualReversible({ actorKind: "PANEL_USER", reversesId: null, docRef: { kind: "cash_shift" } })).toBe(false);
    expect(manualReversible({ actorKind: "PLATFORM_KEY", reversesId: null, docRef: { kind: "manual" } })).toBe(false);
    expect(manualReversible({ actorKind: "PANEL_USER", reversesId: "x", docRef: { kind: "manual" } })).toBe(false);
  });
});

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "d".repeat(48);
const app = buildApp({ db, adminKey: ADMIN, publicBase: "/books" });
let pk: string, tenantId: string;
const P = (method: string, path: string, payload?: unknown, extra: Record<string, string> = {}) =>
  app.inject({ method: method as "GET", url: path, headers: { authorization: `Bearer ${pk}`, ...extra }, payload: payload as object });

async function enter(role: "VIEW" | "EDIT") {
  const r = await P("POST", `/v1/tenants/${tenantId}/panel-links`, { userRef: `u-${role}`, userName: role, role, locale: "ru" });
  const e = await app.inject({ method: "GET", url: r.json().path.replace(/^\/books/, "") });
  return String(e.headers["set-cookie"]).split(";")[0];
}
const get = (cookie: string, path: string) => app.inject({ method: "GET", url: path, headers: { cookie } });
const post = (cookie: string, path: string, body: string) =>
  app.inject({ method: "POST", url: path, headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, payload: body });
const field = (html: string, name: string) => new RegExp(`name="${name}" value="([^"]+)"`).exec(html)![1];

beforeAll(async () => {
  await purgeTenants(db, { source: "manual-test" });
  pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "t", source: "manual-test" } })).json().key;
  tenantId = (await P("POST", "/v1/tenants", { externalId: "m1", name: "Мастерская", country: "AT", baseCurrency: "EUR", profiles: ["services"], locale: "ru" })).json().tenant.id;
});
afterAll(async () => { await purgeTenants(db, { source: "manual-test" }); await app.close(); await db.$disconnect(); });

describe("ручная проводка в панели", () => {
  it("смотрящему формы нет, ведущий проводит, повтор той же формы — та же проводка, сторно", async () => {
    const viewer = await enter("VIEW");
    expect((await get(viewer, "/panel/entries/new")).statusCode).toBe(403);
    expect((await get(viewer, "/panel/journal")).body).not.toContain("entries/new");

    const ed = await enter("EDIT");
    const form = await get(ed, "/panel/entries/new");
    expect(form.statusCode).toBe(200);
    const csrf = field(form.body, "csrf");
    const nonce = field(form.body, "nonce");
    const rowsOf = (pairs: string[][]) => pairs.map(([a, s, m]) => `acc=${a}&side=${s}&amt=${encodeURIComponent(m)}&val=&lmemo=`).join("&");
    const base = `csrf=${csrf}&nonce=${nonce}&kind=manual&date=2026-12-20&memo=${encodeURIComponent("Зарплата декабря")}`;

    const bad = await post(ed, "/panel/entries", `${base}&${rowsOf([["53", "D", "1000"], ["25", "C", "900"]])}`);
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toContain("Дебет и кредит не сходятся");
    expect(bad.body).toContain('value="900"'); // набранное не пропадает

    const ok = await post(ed, "/panel/entries", `${base}&${rowsOf([["53", "D", "1 000,00"], ["25", "C", "1000"]])}`);
    expect(ok.statusCode).toBe(303);
    const again = await post(ed, "/panel/entries", `${base}&${rowsOf([["53", "D", "1 000,00"], ["25", "C", "1000"]])}`);
    expect(again.headers.location).toBe(ok.headers.location);
    expect(await db.entry.count({ where: { tenantId } })).toBe(1);

    const entryPath = String(ok.headers.location).replace(/^\/books/, "").replace(/\?.*/, "");
    const pg = await get(ed, entryPath);
    expect(pg.body).toContain("Сторнировать проводку");
    const noReason = await post(ed, `${entryPath}/reverse`, `csrf=${csrf}&date=2026-12-21&memo=x`);
    expect(noReason.headers.location).toContain("e=reason_required");
    const rev = await post(ed, `${entryPath}/reverse`, `csrf=${csrf}&date=2026-12-21&memo=${encodeURIComponent("ошибка в сумме")}`);
    expect(rev.statusCode).toBe(303);
    const storno = await db.entry.findFirst({ where: { tenantId, reversesId: { not: null } } });
    expect(storno?.memo).toBe("Сторно № 1: ошибка в сумме");
    expect((await get(ed, entryPath)).body).not.toContain("Сторнировать проводку");
  });

  it("вводные остатки: разница на счёте 33, чужую проводку панель не сторнирует", async () => {
    const ed = await enter("EDIT");
    const form = await get(ed, "/panel/entries/new?opening=1");
    const csrf = field(form.body, "csrf");
    const body = `csrf=${csrf}&nonce=${field(form.body, "nonce")}&kind=opening&date=2026-12-01&memo=&acc=16&side=D&amt=500&val=&lmemo=&acc=21&side=C&amt=200&val=&lmemo=`;
    const r = await post(ed, "/panel/entries", body);
    expect(r.statusCode).toBe(303);
    const e = await db.entry.findFirst({ where: { tenantId, memo: "Вводные остатки" }, include: { lines: { include: { account: true } } } });
    const opening = e!.lines.find((l) => l.account.systemKey === "opening")!;
    expect(opening.side).toBe("C");
    expect(opening.baseAmount.toString()).toBe("300");

    const api = await P("POST", "/v1/entries", { date: "2026-12-05", lines: [{ accountKey: "fees_exp", side: "D", amount: "4" }, { accountKey: "payables", side: "C", amount: "4" }] }, { "x-books-tenant": tenantId });
    const apiPage = await get(ed, `/panel/entries/${api.json().entry.id}`);
    expect(apiPage.body).not.toContain("Сторнировать проводку");
    const forced = await post(ed, `/panel/entries/${api.json().entry.id}/reverse`, `csrf=${csrf}&date=2026-12-06&memo=${encodeURIComponent("попытка")}`);
    expect(forced.headers.location).toContain("e=not_manual");
  });
});
