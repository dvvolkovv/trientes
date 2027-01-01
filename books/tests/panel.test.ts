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
// Узел сети для сверки кошельков: в сети 0,9 BTC (в книге после теста криптоучёта — ноль).
const chainFetch = async (u: string) => u.includes("/address/")
  ? new Response(JSON.stringify({ chain_stats: { funded_txo_sum: 90_000_000, spent_txo_sum: 0 } }), { status: 200 })
  : new Response("{}", { status: 404 });
const app = buildApp({ db, adminKey: ADMIN, publicBase: "/books", chainFetch });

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

describe("выгрузки DATEV, Xero, QuickBooks и SAF-T в панели", () => {
  const post = (cookie: string, path: string, fields: Record<string, string>) =>
    app.inject({ method: "POST", url: path, headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, payload: new URLSearchParams(fields).toString() });
  const csrfOf = (html: string) => /name="csrf" value="([0-9a-f]{64})"/.exec(html)?.[1] ?? "";
  const today = new Date().toISOString().slice(0, 10);
  const q = `?from=${today.slice(0, 7)}-01&to=${today}`;

  it("без настроек файла нет; с настройками DATEV — подсказки SKR03 и файл в Windows-1252", async () => {
    const edit = await enter("EDIT", "Борис");
    const pg = await get(edit.cookie, `/panel/exports${q}`);
    expect(pg.body).toContain("Ещё не настроено");
    expect((await get(edit.cookie, `/panel/exports/datev.csv${q}`)).statusCode).toBe(409);
    const csrf = csrfOf(pg.body);
    const bad = await post(edit.cookie, `/panel/exports/settings/datev${q}`, { csrf, chart: "SKR03", advisor: "12", client: "1", fiscalStartMonth: "1", "a:16": "" });
    expect(bad.headers.location).toContain("e=advisor_invalid");
    const ok = await post(edit.cookie, `/panel/exports/settings/datev${q}`, { csrf, chart: "SKR03", advisor: "29098", client: "55003", fiscalStartMonth: "1", fill: "1", "a:16": "", "a:41": "", "a:51": "", "a:17": "" });
    expect(ok.headers.location).toContain("ok=1");
    const f = await get(edit.cookie, `/panel/exports/datev.csv${q}`);
    expect(f.statusCode).toBe(200);
    expect(f.headers["content-type"]).toContain("windows-1252");
    const body = f.rawPayload.toString("latin1");
    expect(body.startsWith('"EXTF";700;21;')).toBe(true);
    expect(body).toContain(";1400;8200;");
    expect(body).toContain(";3200;3980;");
  });

  it("смотрящему — ни настроек, ни файла; Xero, QuickBooks и SAF-T собираются", async () => {
    const view = await enter("VIEW");
    expect((await get(view.cookie, `/panel/exports/xero.csv${q}`)).statusCode).toBe(403);
    const edit = await enter("EDIT", "Борис");
    const csrf = csrfOf((await get(edit.cookie, `/panel/exports${q}`)).body);
    const v = await post(view.cookie, `/panel/exports/settings/xero${q}`, { csrf, dateFormat: "DMY", taxRate: "No VAT" });
    expect(v.headers.location).toContain("e=csrf");
    await post(edit.cookie, `/panel/exports/settings/xero${q}`, { csrf, dateFormat: "DMY", taxRate: "No VAT", "a:16": "610", "a:41": "200" });
    const miss = await get(edit.cookie, `/panel/exports${q}`);
    expect(miss.body).toContain("Назовите их счёт");
    expect(miss.body).toContain("51 Себестоимость продаж");
    await post(edit.cookie, `/panel/exports/settings/xero${q}`, { csrf, dateFormat: "DMY", taxRate: "No VAT", "a:51": "310", "a:17": "630" });
    const x = await get(edit.cookie, `/panel/exports/xero.csv${q}`);
    expect(x.statusCode).toBe(200);
    expect(x.body.startsWith("*Narration,*Date")).toBe(true);
    expect(x.body).toContain(",610,No VAT,120.00,");
    await post(edit.cookie, `/panel/exports/settings/quickbooks${q}`, { csrf, dateFormat: "MDY", "a:16": "Accounts Receivable", "a:41": "Sales", "a:51": "COGS", "a:17": "Inventory" });
    expect((await get(edit.cookie, `/panel/exports/quickbooks.csv${q}`)).body).toContain(",Accounts Receivable,120.00,,");
    expect((await get(edit.cookie, `/panel/exports/saft.xml${q}`)).json().code).toBe("registration_missing");
    expect((await post(edit.cookie, `/panel/exports/requisites${q}`, { csrf, legalName: "Лавка GmbH", taxNumber: "ATU12345678", city: "Wien" })).headers.location).toContain("ok=1");
    const sx = await get(edit.cookie, `/panel/exports/saft.xml${q}`);
    expect(sx.statusCode).toBe(200);
    expect(sx.body).toContain("<TaxRegistrationNumber>ATU12345678</TaxRegistrationNumber>");
    expect(sx.body).toContain("<AuditFileCountry>AT</AuditFileCountry>");
    const files = (await db.auditEvent.findMany({ where: { tenantId, action: "PANEL_EXPORTED" } })).map((a) => (a.meta as { file: string }).file);
    expect(files).toEqual(expect.arrayContaining(["datev", "xero", "quickbooks", "saft"]));
  });
});

describe("кассы и смены в панели", () => {
  const post = (cookie: string, path: string, fields: Record<string, string>) =>
    app.inject({ method: "POST", url: path, headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, payload: new URLSearchParams(fields).toString() });
  const csrfOf = (html: string) => /name="csrf" value="([0-9a-f]{64})"/.exec(html)?.[1] ?? "";

  it("смотрящему касс не вести: формы нет, запрос отвергнут", async () => {
    const { cookie } = await enter("VIEW", "Зритель");
    const pg = await get(cookie, "/panel/cash");
    expect(pg.statusCode).toBe(200);
    expect(pg.body).toContain("Вести кассы может");
    const r = await post(cookie, "/panel/cash", { csrf: "0".repeat(64), name: "x" });
    expect(r.headers.location).toBe("/books/panel/cash?e=csrf");
  });

  it("касса, смена, внесение, Z-отчёт с недостачей", async () => {
    const { cookie } = await enter("EDIT", "Анна");
    const csrf = csrfOf((await get(cookie, "/panel/cash")).body);
    expect(csrf).toHaveLength(64);
    expect((await post(cookie, "/panel/cash", { name: "x" })).headers.location).toBe("/books/panel/cash?e=csrf");
    const made = await post(cookie, "/panel/cash", { csrf, name: "Касса <i>", unit: "EUR" });
    const loc = String(made.headers.location);
    expect(loc).toMatch(/^\/books\/panel\/cash\/[a-z0-9]+\?ok=1$/);
    const desk = loc.replace("/books/panel/", "").replace("?ok=1", "");
    const page1 = await get(cookie, `/panel/${desk}`);
    expect(page1.body).toContain("Касса &lt;i&gt;");
    expect(page1.body).toContain("Открыть смену");
    expect((await post(cookie, `/panel/${desk}/open`, { csrf, count: "сто" })).headers.location).toBe(`/books/panel/${desk}?e=count_invalid`);
    expect((await post(cookie, `/panel/${desk}/open`, { csrf, count: "50,00" })).headers.location).toBe(`/books/panel/${desk}?ok=1`);
    const page2 = (await get(cookie, `/panel/${desk}`)).body;
    const shift = /\/books\/panel\/shifts\/([a-z0-9]+)\/move/.exec(page2)?.[1];
    expect(shift).toBeTruthy();
    expect((await post(cookie, `/panel/shifts/${shift}/move`, { csrf, kind: "CASH_IN", amount: "10", counter: "transit", memo: "размен" })).headers.location).toBe(`/books/panel/${desk}?ok=1`);
    expect((await get(cookie, `/panel/${desk}`)).body).toContain("размен");
    const closed = await post(cookie, `/panel/shifts/${shift}/close`, { csrf, cash_sales: "40", counted: "99" });
    expect(closed.headers.location).toBe(`/books/panel/shifts/${shift}?ok=1`);
    const z = (await get(cookie, `/panel/shifts/${shift}`)).body;
    expect(z).toContain("Z-отчёт · смена № 1");
    expect(z).toContain("Недостача");
    expect(z).toContain("1,00 EUR");
    expect((await get(cookie, "/panel/activity")).body).toContain("Закрыта смена (Z-отчёт)");
  });
});

describe("счета в панели", () => {
  const postRaw = (cookie: string, path: string, pairs: [string, string][]) =>
    app.inject({ method: "POST", url: path, headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, payload: new URLSearchParams(pairs).toString() });
  const csrfOf = (html: string) => /name="csrf" value="([0-9a-f]{64})"/.exec(html)?.[1] ?? "";

  it("смотрящему — список без формы", async () => {
    const { cookie } = await enter("VIEW", "Зритель");
    const pg = await get(cookie, "/panel/invoices");
    expect(pg.statusCode).toBe(200);
    expect(pg.body).toContain("только смотреть счета");
    expect((await get(cookie, "/panel/invoices/new")).headers.location).toBe("/books/panel/invoices?k=sale&e=forbidden");
  });

  it("новый счёт с новым покупателем, выставление, оплата и старение", async () => {
    const { cookie } = await enter("EDIT", "Анна");
    const form = (await get(cookie, "/panel/invoices/new?k=sale")).body;
    expect(form).toContain("Новый контрагент");
    const csrf = csrfOf(form);
    const base: [string, string][] = [["csrf", csrf], ["kind", "sale"], ["cp", "new"], ["cp_name", "ООО <Ромашка>"], ["date", "2026-12-01"], ["due", "2026-12-05"], ["unit", "EUR"]];
    const empty: [string, string][] = [["desc", ""], ["qty", ""], ["price", ""], ["tax", ""], ["acct", "41"]];
    const bad = await postRaw(cookie, "/panel/invoices", [...base, ["desc", ""], ["qty", "2"], ["price", "5"], ["tax", "20"], ["acct", "41"], ...empty, ["action", "issue"]]);
    expect(bad.headers.location).toBe("/books/panel/invoices/new?k=sale&e=line_description_required&line=1");
    const ok = await postRaw(cookie, "/panel/invoices", [...base, ["desc", "Чай"], ["qty", "2"], ["price", "5,00"], ["tax", "20"], ["acct", "41"], ...empty, ["action", "issue"]]);
    const loc = String(ok.headers.location);
    expect(loc).toMatch(/^\/books\/panel\/invoices\/[a-z0-9]+\?ok=1$/);
    const id = loc.replace("/books/panel/invoices/", "").replace("?ok=1", "");
    const card = (await get(cookie, `/panel/invoices/${id}`)).body;
    expect(card).toContain("ООО &lt;Ромашка&gt;");
    expect(card).toContain("12,00 EUR");
    expect(card).toContain("Записать полученную оплату");
    const money = /<select name="money"><option value="([a-z0-9]+)"/.exec(card)?.[1];
    expect(money).toBeTruthy();
    expect((await postRaw(cookie, `/panel/invoices/${id}/pay`, [["csrf", csrf], ["money", money!], ["amount", "20"], ["date", "2026-12-03"]])).headers.location).toBe(`/books/panel/invoices/${id}?e=amount_exceeds_due`);
    expect((await postRaw(cookie, `/panel/invoices/${id}/pay`, [["csrf", csrf], ["money", money!], ["amount", "2"], ["date", "2026-12-03"]])).headers.location).toBe(`/books/panel/invoices/${id}?ok=1`);
    const list = (await get(cookie, "/panel/invoices?k=sale&f=overdue")).body;
    expect(list).toContain("Оплачен частично");
    expect(list).toContain("Старение открытых долгов");
    expect(list).toContain("10,00 EUR");
    const purch = (await get(cookie, "/panel/invoices/new?k=purchase")).body;
    expect(purch).toContain("Номер счёта у поставщика");
    expect((await get(cookie, "/panel/activity")).body).toContain("Выставлен счёт");
  });
});

describe("банк в панели", () => {
  const postRaw = (cookie: string, path: string, pairs: [string, string][]) =>
    app.inject({ method: "POST", url: path, headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, payload: new URLSearchParams(pairs).toString() });
  const csrfOf = (html: string) => /name="csrf" value="([0-9a-f]{64})"/.exec(html)?.[1] ?? "";
  const upload = (cookie: string, fields: [string, string][], file: string) => {
    const b = "----tbtest";
    const parts = fields.map(([k, v]) => `--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join("")
      + `--${b}\r\nContent-Disposition: form-data; name="file"; filename="st.xml"\r\nContent-Type: text/xml\r\n\r\n${file}\r\n--${b}--\r\n`;
    return app.inject({ method: "POST", url: "/panel/bank/upload", headers: { cookie, "content-type": `multipart/form-data; boundary=${b}` }, payload: Buffer.from(parts) });
  };
  const camt = `<?xml version="1.0"?><Document><BkToCstmrStmt><Stmt><Id>S1</Id><Acct><Id><IBAN>AT611904300234573201</IBAN></Id><Ccy>EUR</Ccy></Acct>
<Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">10.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-12-10</Dt></Dt></Bal>
<Ntry><Amt Ccy="EUR">10.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><Dt>2026-12-09</Dt></BookgDt><AcctSvcrRef>R1</AcctSvcrRef>
<NtryDtls><TxDtls><RltdPties><Dbtr><Nm>Romashka &lt;script&gt;</Nm></Dbtr></RltdPties><RmtInf><Ustrd>Rechnung 1</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
</Stmt></BkToCstmrStmt></Document>`;

  it("смотрящему — без загрузки; владелец заводит счёт, грузит выписку и принимает уверенное", async () => {
    const view = await enter("VIEW", "Зритель");
    const v = (await get(view.cookie, "/panel/bank")).body;
    expect(v).toContain("с правом правки");
    expect(v).not.toContain("multipart/form-data");
    const { cookie } = await enter("EDIT", "Анна");
    const csrf = csrfOf((await get(cookie, "/panel/bank")).body);
    expect((await postRaw(cookie, "/panel/bank/accounts", [["csrf", csrf], ["name", "Erste"], ["iban", "AT61 1904 3002 3457 3201"], ["unit", "EUR"]])).headers.location).toBe("/books/panel/bank?ok=1");
    const pg = (await get(cookie, "/panel/bank")).body;
    expect(pg).toContain("AT611904300234573201");
    const money = /<select name="money"><option value="([a-z0-9]+)"/.exec(pg)?.[1]!;
    expect((await upload(cookie, [["csrf", "x"], ["money", money]], camt)).headers.location).toBe("/books/panel/bank?e=csrf");
    const up = await upload(cookie, [["csrf", csrf], ["money", money]], camt);
    const loc = String(up.headers.location);
    expect(loc).toMatch(/^\/books\/panel\/bank\/[a-z0-9]+\?ok=1$/);
    const stId = loc.replace("/books/panel/bank/", "").replace("?ok=1", "");
    expect((await upload(cookie, [["csrf", csrf], ["money", money]], camt)).headers.location).toBe(`/books/panel/bank/${stId}?e=already_imported`);
    const st = (await get(cookie, `/panel/bank/${stId}`)).body;
    expect(st).toContain("Romashka &lt;script&gt;");
    expect(st).toContain("Принять уверенные (1)");
    expect(st).toContain("номер в назначении");
    expect((await postRaw(cookie, `/panel/bank/${stId}/auto`, [["csrf", csrf]])).headers.location).toBe(`/books/panel/bank/${stId}?ok=1`);
    const after = (await get(cookie, `/panel/bank/${stId}?f=all`)).body;
    expect(after).toContain("Оплата счёта");
    expect(after).toContain("Выписка сходится с книгой");
    const list = (await get(cookie, "/panel/invoices?k=sale&f=all")).body;
    expect(list).toContain("Оплачен");
    const lid = /bank\/lines\/([a-z0-9]+)\/undo/.exec(after)?.[1]!;
    const back = encodeURIComponent(`/books/panel/bank/${stId}?f=all#l1`);
    expect((await postRaw(cookie, `/panel/bank/lines/${lid}/undo?b=${back}`, [["csrf", csrf]])).headers.location).toBe(`/books/panel/bank/${stId}?f=all&ok=1#l1`);
    expect((await postRaw(cookie, `/panel/bank/lines/${lid}/ignore?b=${encodeURIComponent("https://evil.example/")}`, [["csrf", csrf], ["reason", "ok"]])).headers.location).toBe("/books/panel/bank?e=reason_required");
    expect((await get(cookie, "/panel/activity")).body).toContain("Загружена выписка");
  });
});

describe("криптоучёт в панели", () => {
  const postRaw = (cookie: string, path: string, pairs: [string, string][]) =>
    app.inject({ method: "POST", url: path, headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, payload: new URLSearchParams(pairs).toString() });
  const csrfOf = (html: string) => /name="csrf" value="([0-9a-f]{64})"/.exec(html)?.[1] ?? "";

  it("книга монет: смотрящему без кнопок, правящий проводит результат и метод запирается", async () => {
    const as = { "x-books-tenant": tenantId };
    expect((await P("POST", "/v1/assets", { code: "BTC", name: "Bitcoin <x>", network: "bitcoin", decimals: 8 }, as)).statusCode).toBe(201);
    const w = (await P("POST", "/v1/money-accounts", { kind: "CRYPTO_WALLET", name: "Кошелёк", unit: "BTC" }, as)).json().money_account.id;
    for (const [date, side, base] of [["2026-11-01", "D", "100"], ["2026-11-02", "C", "160"]] as const) {
      expect((await P("POST", "/v1/entries", { date, lines: [{ moneyAccount: w, side, amount: "1", baseAmount: base }, { accountKey: "transit", side: side === "D" ? "C" : "D", amount: base }] }, as)).statusCode).toBe(201);
    }
    const view = await enter("VIEW", "Зритель");
    const v = (await get(view.cookie, "/panel/crypto?d=2026-11-30")).body;
    expect(v).toContain("Bitcoin &lt;x&gt;");
    expect(v).toContain("+60,00 EUR");
    expect(v).not.toContain("Провести реализованный");
    const { cookie } = await enter("EDIT", "Анна");
    const pg = (await get(cookie, "/panel/crypto?d=2026-11-30")).body;
    const csrf = csrfOf(pg);
    expect(pg).toContain("Провести реализованный результат на 30.11.2026");
    expect((await postRaw(cookie, "/panel/crypto/post", [["csrf", csrf], ["d", "2026-11-30"]])).headers.location).toBe("/books/panel/crypto?d=2026-11-30&n=1");
    const after = (await get(cookie, "/panel/crypto?d=2026-11-30")).body;
    expect(after).toContain("Заперт первым проведённым результатом");
    expect(after).not.toContain("Провести реализованный");
    expect((await postRaw(cookie, "/panel/crypto/method", [["csrf", csrf], ["method", "AVERAGE"]])).headers.location).toBe("/books/panel/crypto?e=method_locked");
    expect((await get(cookie, "/panel/activity")).body).toContain("Проведён реализованный результат по монетам");

    // Сверка с цепью: смотрящий видит причину без форм, правящий задаёт адрес и сверяет.
    expect(v).toContain("Нет адреса — укажите его");
    expect(v).not.toContain("Сверить сейчас");
    expect((await postRaw(cookie, `/panel/crypto/chain/${w}`, [["csrf", csrf], ["network", ""], ["address", "0xnope"]])).headers.location).toBe("/books/panel/crypto?e=address_invalid");
    expect((await postRaw(cookie, `/panel/crypto/chain/${w}`, [["csrf", csrf], ["network", "BTC"], ["address", "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"]])).headers.location).toBe("/books/panel/crypto?ok=1");
    expect((await get(cookie, "/panel/crypto")).body).toContain("Ещё не сверялся");
    expect((await postRaw(cookie, `/panel/crypto/check/${w}`, [["csrf", csrf]])).headers.location).toBe("/books/panel/crypto?c=DIFF");
    const checked = (await get(cookie, "/panel/crypto?c=DIFF")).body;
    expect(checked).toContain("Сверено: сеть и книга расходятся.");
    expect(checked).toContain("+0,9 BTC");
    expect((await postRaw(cookie, `/panel/crypto/check/${w}`, [["csrf", csrf]])).headers.location).toBe("/books/panel/crypto?e=too_soon");
    // У смотрящего на странице нет форм, а значит и токена: дверь отказывает раньше роли.
    expect((await postRaw(view.cookie, `/panel/crypto/check/${w}`, [["csrf", csrfOf(v)]])).headers.location).toMatch(/\?e=(csrf|forbidden)$/);
    expect((await get(cookie, "/panel/activity")).body).toContain("Кошелёк сверен с блокчейном");
  });
});
