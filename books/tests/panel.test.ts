import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { formatAmount, formatDate } from "../src/panel/format.js";
import { balanceSheet, csv, profitAndLoss, type TBRow } from "../src/panel/reports.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "c".repeat(48);
const app = buildApp({ db, adminKey: ADMIN, publicBase: "/books" });

async function wipe() {
  await db.auditEvent.deleteMany();
  await db.apiKey.deleteMany();
  await purgeTenants(db, {});
}

let pk: string, tenantId: string;
const P = (method: string, path: string, payload?: unknown, extra: Record<string, string> = {}) =>
  app.inject({ method: method as "GET", url: path, headers: { authorization: `Bearer ${pk}`, ...extra }, payload: payload as object });

async function enter(role: "VIEW" | "EDIT", name = "Анна") {
  const r = await P("POST", `/v1/tenants/${tenantId}/panel-links`, { userRef: "u1", userName: name, role, locale: "ru" });
  expect(r.statusCode).toBe(201);
  const path: string = r.json().path;
  expect(path.startsWith("/books/panel/enter?t=")).toBe(true);
  const inner = path.replace(/^\/books/, "");
  const e = await app.inject({ method: "GET", url: inner });
  expect(e.statusCode).toBe(303);
  expect(e.headers.location).toBe("/books/panel/");
  const set = String(e.headers["set-cookie"]);
  expect(set).toMatch(/HttpOnly; Secure; SameSite=Lax/);
  expect(set).toMatch(/Path=\/books\/panel/);
  return { cookie: set.split(";")[0], inner };
}
const get = (cookie: string, path: string) => app.inject({ method: "GET", url: path, headers: { cookie } });

beforeAll(async () => {
  await wipe();
  pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "t", source: "panel-test" } })).json().key;
  tenantId = (await P("POST", "/v1/tenants", { externalId: "c1", name: "Лавка <b>", country: "AT", baseCurrency: "EUR", profiles: ["trade"], locale: "ru" })).json().tenant.id;
  const as = { "x-books-tenant": tenantId };
  const today = new Date().toISOString().slice(0, 10);
  for (const [ext, amt] of [["hj:sale:1", "120"], ["hj:sale:2", "1234567.5"]] as const) {
    const r = await P("POST", "/v1/entries", {
      date: today, externalId: ext, memo: "=HYPERLINK(\"x\")",
      lines: [{ accountKey: "receivables", side: "D", amount: amt }, { accountKey: "sales", side: "C", amount: amt }],
    }, as);
    expect(r.statusCode).toBe(201);
  }
  const c = await P("POST", "/v1/entries", {
    date: today, externalId: "hj:cogs:1",
    lines: [{ accountKey: "cogs", side: "D", amount: "20" }, { accountKey: "inventory", side: "C", amount: "20" }],
  }, as);
  expect(c.statusCode).toBe(201);
});
afterAll(async () => { await wipe(); await app.close(); await db.$disconnect(); });

describe("вход в панель", () => {
  it("ссылку выдаёт только платформа своей организации", async () => {
    const other = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "o", source: "other" } })).json().key;
    const r = await app.inject({ method: "POST", url: `/v1/tenants/${tenantId}/panel-links`, headers: { authorization: `Bearer ${other}` }, payload: { userRef: "x", userName: "x", role: "EDIT" } });
    expect(r.statusCode).toBe(404);
    expect((await P("POST", `/v1/tenants/${tenantId}/panel-links`, { userRef: "x", userName: "", role: "EDIT" })).json().code).toBe("user_name_required");
    expect((await P("POST", `/v1/tenants/${tenantId}/panel-links`, { userRef: "x", userName: "x", role: "OWNER" })).statusCode).toBe(400);
  });

  it("ссылка одноразовая; без сеанса — просьба открыть заново", async () => {
    const { inner } = await enter("VIEW");
    const again = await app.inject({ method: "GET", url: inner });
    expect(again.statusCode).toBe(410);
    expect(again.body).toContain("Ссылка не работает");
    expect((await app.inject({ method: "GET", url: "/panel/enter?t=bad" })).statusCode).toBe(400);
    const anon = await app.inject({ method: "GET", url: "/panel/", headers: { "accept-language": "ru-RU,ru;q=0.9" } });
    expect(anon.statusCode).toBe(401);
    expect(anon.body).toContain("Откройте учёт заново");
  });

  it("просроченная ссылка не пускает", async () => {
    const r = await P("POST", `/v1/tenants/${tenantId}/panel-links`, { userRef: "u1", userName: "Анна", role: "VIEW" });
    const tok = new URL(r.json().path, "http://x").searchParams.get("t")!;
    await db.panelLink.updateMany({ where: { usedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await app.inject({ method: "GET", url: `/panel/enter?t=${tok}` })).statusCode).toBe(410);
  });
});

describe("страницы панели", () => {
  it("сводка, журнал, отчёты и план счетов открываются и экранируют данные", async () => {
    const { cookie } = await enter("VIEW");
    const s = await get(cookie, "/panel/");
    expect(s.statusCode).toBe(200);
    expect(s.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(s.body).toContain("Лавка &lt;b&gt;");
    expect(s.body).not.toContain("Лавка <b>");
    expect(s.body).toContain("1\u202f234\u202f687,50"); // доходы месяца
    expect(s.body).toContain("Вы вошли как Анна");
    const j = await get(cookie, "/panel/journal");
    expect(j.body).toContain("№ 3");
    expect(j.body).toContain("Документ Trientes: sale:1");
    const pnl = await get(cookie, "/panel/reports/pnl");
    expect(pnl.body).toContain("1\u202f234\u202f667,50"); // результат: доходы − себестоимость
    const bal = await get(cookie, "/panel/reports/balance");
    expect(bal.body).toContain("Активы равны обязательствам и капиталу.");
    const tb = await get(cookie, "/panel/reports/trial-balance?from=2026-99-01&to=x");
    expect(tb.statusCode).toBe(200);
    expect((await get(cookie, "/panel/accounts")).body).toContain("Выручка");
    expect((await get(cookie, "/panel/entries/nope")).statusCode).toBe(404);
    expect((await get(cookie, "/panel/activity")).body).toContain("Вошёл в учёт");
  });

  it("смотрящий не выгружает, выгружающий получает CSV с защитой от формул", async () => {
    const view = await enter("VIEW");
    expect((await get(view.cookie, "/panel/exports/journal.csv")).statusCode).toBe(403);
    expect((await get(view.cookie, "/panel/exports")).body).toContain("Попросите владельца");
    const edit = await enter("EDIT", "Борис");
    const f = await get(edit.cookie, "/panel/exports/journal.csv");
    expect(f.statusCode).toBe(200);
    expect(f.headers["content-disposition"]).toMatch(/attachment; filename="trientes-books-.*-journal-/);
    expect(f.body.startsWith("\ufeffentry_no,date,memo")).toBe(true);
    expect(f.body).toContain(`"'=HYPERLINK(""x"")"`);
    const t = await get(edit.cookie, "/panel/exports/trial-balance.csv");
    expect(t.body).toContain("41,Выручка,INCOME,no");
    const acts = await db.auditEvent.count({ where: { tenantId, action: "PANEL_EXPORTED" } });
    expect(acts).toBe(2);
  });

  it("выход гасит сеанс; приостановленная организация не открывается", async () => {
    const { cookie } = await enter("EDIT");
    // Как отправляет браузер: urlencoded с пустым телом.
    const out = await app.inject({ method: "POST", url: "/panel/logout", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, payload: "" });
    expect(out.statusCode).toBe(303);
    expect((await get(cookie, "/panel/")).statusCode).toBe(401);
    const s2 = await enter("VIEW");
    await db.tenant.update({ where: { id: tenantId }, data: { status: "SUSPENDED" } });
    expect((await get(s2.cookie, "/panel/")).statusCode).toBe(403);
    expect((await P("POST", `/v1/tenants/${tenantId}/panel-links`, { userRef: "u", userName: "x", role: "VIEW" })).json().code).toBe("tenant_suspended");
    await db.tenant.update({ where: { id: tenantId }, data: { status: "ACTIVE" } });
  });
});

describe("числа и отчёты панели", () => {
  it("суммы форматируются строкой, без потери копеек", () => {
    expect(formatAmount("1234567.5", "ru")).toBe("1\u202f234\u202f567,50");
    expect(formatAmount("-0.00", "en")).toBe("0.00");
    expect(formatAmount("-12.3456", "en", 2)).toBe("−12.3456");
    expect(formatAmount("99999999999999999999.01", "en")).toBe("99,999,999,999,999,999,999.01");
    expect(formatAmount("0.00030000", "ru", 0)).toBe("0,0003");
    expect(formatDate("2026-12-31", "ru")).toBe("31.12.2026");
    expect(formatDate("2026-12-31", "en")).toBe("2026-12-31");
  });

  const row = (code: string, type: string, debit: string, credit: string, closing = "0"): TBRow =>
    ({ code, name: code, type, postable: true, parent: null, system_key: null, opening: "0", debit, credit, closing });

  it("прибыль — доходы минус расходы; баланс сходится вместе с незакрытым результатом", () => {
    const rows = [row("16", "ASSET", "100", "0", "100"), row("41", "INCOME", "0", "100", "-100"), row("51", "EXPENSE", "30", "0", "30"), row("17", "ASSET", "0", "30", "-30")];
    expect(profitAndLoss(rows).result).toBe("70");
    const b = balanceSheet(rows);
    expect(b.assets.total).toBe("70");
    expect(b.result).toBe("70");
    expect(b.balanced).toBe(true);
  });

  it("CSV: число с минусом остаётся числом, текст-формула получает апостроф", () => {
    expect(csv(["a"], [["-5"], ["-x"], ["+1"], ["a,b"]])).toBe("\ufeffa\r\n-5\r\n'-x\r\n'+1\r\n\"a,b\"\r\n");
  });
});
