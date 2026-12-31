import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { Dec } from "../src/core/money.js";
import { decodeStatement, detectFormat, parseCamt053, parseMt940, parseXml, type ParsedStatement } from "../src/core/bank-parse.js";
import { candidates, dedupKeys, nameMatches, sureMatch, textHasNumber, textHasRef, type OpenInvoice } from "../src/core/bank-rules.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");

const IBAN = "AT611904300234573201";

function camt(entries: string, open = "1000.00", close = "1413.50") {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08">
 <BkToCstmrStmt><GrpHdr><MsgId>M1</MsgId></GrpHdr>
  <Stmt><Id>ST-2026-12</Id>
   <Acct><Id><IBAN>${IBAN}</IBAN></Id><Ccy>EUR</Ccy></Acct>
   <Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">${open}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-12-01</Dt></Dt></Bal>
   <Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">${close}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-12-20</Dt></Dt></Bal>
   ${entries}
  </Stmt>
 </BkToCstmrStmt>
</Document>`;
}
const ntry = (ref: string, amt: string, ind: "CRDT" | "DBIT", date: string, party: string, text: string, sts = "BOOK") => `
   <Ntry><Amt Ccy="EUR">${amt}</Amt><CdtDbtInd>${ind}</CdtDbtInd><Sts><Cd>${sts}</Cd></Sts>
    <BookgDt><Dt>${date}</Dt></BookgDt><ValDt><Dt>${date}</Dt></ValDt><AcctSvcrRef>${ref}</AcctSvcrRef>
    <NtryDtls><TxDtls><Refs><EndToEndId>NOTPROVIDED</EndToEndId></Refs>
     <RltdPties><${ind === "CRDT" ? "Dbtr" : "Cdtr"}><Pty><Nm>${party}</Nm></Pty></${ind === "CRDT" ? "Dbtr" : "Cdtr"}>
      <${ind === "CRDT" ? "DbtrAcct" : "CdtrAcct"}><Id><IBAN>DE89370400440532013000</IBAN></Id></${ind === "CRDT" ? "DbtrAcct" : "CdtrAcct"}></RltdPties>
     <RmtInf><Ustrd>${text}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>`;

const SAMPLE = camt([
  ntry("B1", "36.00", "CRDT", "2026-12-05", "Romashka GmbH", "INV 1 Danke"),
  ntry("B2", "120.00", "DBIT", "2026-12-06", "Teehaus Wien", "Rechnung A-77"),
  ntry("B3", "2.50", "DBIT", "2026-12-07", "Erste Bank", "Kontofuehrung"),
  ntry("B4", "500.00", "CRDT", "2026-12-08", "Unbekannt &amp; Co", "Einlage"),
  ntry("B5", "9.99", "CRDT", "2026-12-09", "X", "pending", "PDNG"),
].join(""));

const MT = `:20:STARTUMS
:25:${IBAN}
:28C:00001/001
:60F:C261201EUR1000,00
:61:2612051205C36,00NTRFNONREF//B1
:86:166?00GUTSCHRIFT?20EREF+E2E-1 SVWZ+INV 1?21 Danke?32Romashka GmbH?31DE89370400440532013000
:61:2612071207D2,50NCHG//B3
:86:Kontofuehrung
:62F:C261231EUR1033,50
-`;

describe("разбор выписок", () => {
  it("маленький XML: атрибуты, сущности, CDATA, пространства имён", () => {
    const x = parseXml(`<?xml version="1.0"?><a:R xmlns:a="u"><B c="1&amp;2">x &lt; y</B><![CDATA[<raw>]]><!-- c --><D/></a:R>`)!;
    const r = x.kids[0];
    expect(r.name).toBe("R");
    expect(r.kids[0]).toMatchObject({ name: "B", attrs: { c: "1&2" }, text: "x < y" });
    expect(r.text).toContain("<raw>");
    expect(parseXml("<a><b></a>")).toBeNull();
  });
  it("CAMT.053: остатки, знак, контрагент, назначение; ожидающие строки не берутся", () => {
    expect(detectFormat(SAMPLE)).toBe("CAMT053");
    const s = parseCamt053(SAMPLE) as ParsedStatement;
    expect(s).toMatchObject({ iban: IBAN, unit: "EUR", ref: "ST-2026-12", openingDate: "2026-12-01", closingDate: "2026-12-20" });
    expect([s.openingBalance!.toString(), s.closingBalance!.toString()]).toEqual(["1000", "1413.5"]);
    expect(s.lines.map((l) => l.amount.toString())).toEqual(["36", "-120", "-2.5", "500"]);
    expect(s.lines[0]).toMatchObject({ counterName: "Romashka GmbH", counterIban: "DE89370400440532013000", remittance: "INV 1 Danke", endToEnd: null, bankRef: "B1" });
    expect(s.lines[3].counterName).toBe("Unbekannt & Co");
  });
  it("CAMT: чужая валюта строки — отказ, не тот файл — отказ", () => {
    expect(parseCamt053(SAMPLE.replace('<Amt Ccy="EUR">500.00', '<Amt Ccy="USD">500.00'))).toEqual({ code: "mixed_currency" });
    expect(parseCamt053("<Document><Other/></Document>")).toEqual({ code: "not_camt053" });
    expect(parseCamt053("<Document><BkToCstmrStmt>")).toEqual({ code: "xml_invalid" });
  });
  it("MT940: поля :86: по-немецки, переход года в дате проводки, знаки", () => {
    expect(detectFormat(MT)).toBe("MT940");
    const s = parseMt940(MT) as ParsedStatement;
    expect(s).toMatchObject({ iban: IBAN, unit: "EUR", openingDate: "2026-12-01", closingDate: "2026-12-31" });
    expect(s.closingBalance!.toString()).toBe("1033.5");
    expect(s.lines[0]).toMatchObject({ bookingDate: "2026-12-05", counterName: "Romashka GmbH", remittance: "INV 1 Danke", endToEnd: "E2E-1", bankRef: "B1" });
    expect(s.lines[1]).toMatchObject({ remittance: "Kontofuehrung" });
    expect(s.lines[1].amount.toString()).toBe("-2.5");
    const roll = parseMt940(MT.replace(":61:2612071207D2,50", ":61:2701021231D2,50")) as ParsedStatement;
    expect(roll.lines[1]).toMatchObject({ valueDate: "2027-01-02", bookingDate: "2026-12-31" });
  });
  it("кодировка: UTF-8 как есть, иначе Windows-1252", () => {
    expect(decodeStatement(new Uint8Array([0x4d, 0xfc, 0x6c, 0x6c, 0x65, 0x72]))).toBe("Müller");
    expect(decodeStatement(new TextEncoder().encode("\uFEFFMüller"))).toBe("Müller");
  });
});

describe("правила сверки", () => {
  const inv = (over: Partial<OpenInvoice>): OpenInvoice => ({ id: "i", kind: "SALE", number: 1, supplierRef: null, counterpartyName: "Romashka GmbH", unit: "EUR", due: new Dec(36), date: "2026-12-01", ...over });
  it("номер счёта — только со словом рядом; голое число не считается", () => {
    expect(textHasNumber("INV 1 Danke", 1)).toBe(true);
    expect(textHasNumber("Rechnung Nr. 0012", 12)).toBe(true);
    expect(textHasNumber("счёт №12 от", 12)).toBe(true);
    expect(textHasNumber("Zahlung 12 EUR", 12)).toBe(false);
    expect(textHasNumber("more 12", 12)).toBe(false);
    expect(textHasNumber("INV 120", 12)).toBe(false);
    expect(textHasRef("Rechnung A 77", "A-77")).toBe(true);
    expect(nameMatches("ROMASHKA GMBH WIEN", "Romashka GmbH")).toBe(true);
    expect(nameMatches("Some GmbH", "Romashka GmbH")).toBe(false);
  });
  it("кандидаты по направлению и остатку; уверенное — номер или имя плюс полная сумма", () => {
    const line = { amount: new Dec(36), unit: "EUR", remittance: "INV 1", counterName: "Romashka GmbH", endToEnd: null };
    const list = candidates(line, [inv({}), inv({ id: "b", kind: "PURCHASE" }), inv({ id: "c", due: new Dec(10) }), inv({ id: "d", number: 2 })]);
    expect(list.map((c) => c.invoice.id)).toEqual(["i", "d"]);
    expect(sureMatch(list)?.invoice.id).toBe("i");
    // Два счёта одному покупателю на ту же сумму без номера в тексте — решает человек.
    const twin = candidates({ ...line, remittance: "Danke" }, [inv({}), inv({ id: "d", number: 2 })]);
    expect(twin.length).toBe(2);
    expect(sureMatch(twin)).toBeNull();
    // Частичная оплата — подсказка, не уверенность.
    expect(sureMatch(candidates({ ...line, amount: new Dec(10) }, [inv({})]))).toBeNull();
  });
  it("ключ строки: ссылка банка, иначе порядковый номер одинаковых строк", () => {
    const l = { bookingDate: "2026-12-01", valueDate: null, amount: new Dec(5), counterName: null, counterIban: null, remittance: "x", endToEnd: null, bankRef: null };
    const k = dedupKeys([l, l, { ...l, bankRef: "R" }]);
    expect(new Set(k).size).toBe(3);
    expect(dedupKeys([l])[0]).toBe(k[0]);
  });
});

describe("выписка через API", () => {
  const db = makeDb(url);
  const ADMIN = "d".repeat(48);
  const app = buildApp({ db, adminKey: ADMIN });
  let h: Record<string, string>;
  const call = (method: string, path: string, payload?: unknown) => app.inject({ method: method as "GET", url: path, headers: h, payload: payload as object });
  const by = "Анна";
  let bank: string, st: string, lines: { id: string; amount: string; status: string }[];
  let inv: string, bill: string;

  beforeAll(async () => {
    await purgeTenants(db, { source: "bank-test" });
    const pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "t", source: "bank-test" } })).json().key;
    const t = (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId: "b1", name: "Лавка", country: "AT", baseCurrency: "EUR", profiles: ["trade"], locale: "ru" } })).json().tenant;
    const k = (await app.inject({ method: "POST", url: `/v1/tenants/${t.id}/keys`, headers: { authorization: `Bearer ${pk}` }, payload: { name: "k" } })).json().key;
    h = { authorization: `Bearer ${k}` };
    const cust = (await call("POST", "/v1/counterparties", { kind: "CUSTOMER", name: "Romashka GmbH" })).json().counterparty.id;
    const sup = (await call("POST", "/v1/counterparties", { kind: "SUPPLIER", name: "Teehaus Wien" })).json().counterparty.id;
    inv = (await call("POST", "/v1/invoices", { kind: "SALE", counterparty: cust, date: "2026-12-01", issue: true, lines: [{ description: "Чай", qty: "3", price: "10", taxPercent: "20" }], by })).json().invoice.id;
    bill = (await call("POST", "/v1/invoices", { kind: "PURCHASE", counterparty: sup, supplierRef: "A-77", date: "2026-12-02", pricesIncludeTax: true, issue: true, lines: [{ description: "Чай оптом", qty: "10", price: "12", taxPercent: "20", account: "17" }], by })).json().invoice.id;
  });
  afterAll(async () => { await purgeTenants(db, { source: "bank-test" }); await app.close(); await db.$disconnect(); });

  it("банковский счёт; не тот IBAN и не та валюта — отказ", async () => {
    expect((await call("POST", "/v1/bank-accounts", { name: "Erste", iban: "AT00 bad", by })).json().code).toBe("iban_invalid");
    bank = (await call("POST", "/v1/bank-accounts", { name: "Erste", iban: IBAN, bankName: "Erste Bank", by })).json().money_account;
    const usd = (await call("POST", "/v1/bank-accounts", { name: "USD", unit: "USD", by })).json().money_account;
    expect((await call("POST", `/v1/bank-accounts/${usd}/statements`, { file: SAMPLE, by })).json().code).toBe("statement_unit_mismatch");
    const other = (await call("POST", "/v1/bank-accounts", { name: "Другой", iban: "DE89370400440532013000", by })).json().money_account;
    expect((await call("POST", `/v1/bank-accounts/${other}/statements`, { file: SAMPLE, by })).json().code).toBe("statement_iban_mismatch");
    expect((await call("POST", `/v1/bank-accounts/${bank}/statements`, { file: "hello", by })).json().code).toBe("statement_format_unknown");
  });

  it("загрузка: строки без проводок; повтор файла — отказ; перекрывающаяся выписка — без дублей", async () => {
    const r = (await call("POST", `/v1/bank-accounts/${bank}/statements`, { file: SAMPLE, by })).json();
    expect(r).toMatchObject({ ok: true, lines: 4, duplicates: 0 });
    st = r.statement.id;
    expect((await call("POST", `/v1/bank-accounts/${bank}/statements`, { file: SAMPLE, by })).json()).toMatchObject({ code: "already_imported", detail: st });
    const mt = (await call("POST", `/v1/bank-accounts/${bank}/statements`, { file_base64: Buffer.from(MT).toString("base64"), by })).json();
    expect(mt).toMatchObject({ ok: true, lines: 0, duplicates: 2 });
    expect((await call("DELETE", `/v1/bank-statements/${mt.statement.id}`, { by })).json().ok).toBe(true);
    const tb = (await call("GET", "/v1/reports/trial-balance?from=2026-01-01&to=2026-12-31")).json();
    expect(tb.accounts.find((a: { name: string; closing: string }) => a.name === "Erste")?.closing ?? "0").toBe("0");
  });

  it("принять уверенные: оплата счёта покупателя и счёта поставщика; прочее ждёт человека", async () => {
    const before = (await call("GET", `/v1/bank-statements/${st}`)).json();
    lines = before.lines;
    const cand = (await call("GET", `/v1/bank-lines/${lines[0].id}/candidates`)).json();
    expect(cand.candidates[0]).toMatchObject({ invoice: inv, reasons: ["ref", "amount", "name"] });
    const a = (await call("POST", `/v1/bank-statements/${st}/auto-match`, { by })).json();
    expect(a).toMatchObject({ matched: 2, failed: 0 });
    expect((await call("GET", `/v1/invoices/${inv}`)).json().invoice).toMatchObject({ pay_state: "paid" });
    expect((await call("GET", `/v1/invoices/${bill}`)).json().invoice).toMatchObject({ pay_state: "paid" });
    expect((await call("POST", `/v1/bank-lines/${lines[0].id}/match`, { invoice: inv, by })).json().code).toBe("line_decided");
  });

  it("строка на счёт плана, пропуск с причиной, сверка с книгой", async () => {
    expect((await call("POST", `/v1/bank-lines/${lines[2].id}/post`, { account: "58", by })).json().ok).toBe(true);
    expect((await call("POST", `/v1/bank-lines/${lines[3].id}/match`, { invoice: bill, by })).json().code).toBe("direction_mismatch");
    expect((await call("POST", `/v1/bank-lines/${lines[3].id}/post`, { account: "11.01", by })).json().code).toBe("post_account_invalid");
    expect((await call("POST", `/v1/bank-lines/${lines[3].id}/ignore`, { reason: "x", by })).json().code).toBe("reason_required");
    expect((await call("POST", `/v1/bank-lines/${lines[3].id}/ignore`, { reason: "вклад учредителя проведён вручную", by })).json().ok).toBe(true);
    const s = (await call("GET", `/v1/bank-statements/${st}`)).json().statement.reconciliation;
    // Книга: −120 −2,50 +36 = −86,50; выписка 1413,50 — разница 1500 = остаток 1000 и вклад 500, которых нет в учёте.
    expect(s).toMatchObject({ book_balance: "-86.5", difference: "1500", open_lines: 0, counts: { matched: 2, posted: 1, ignored: 1, open: 0 } });
  });

  it("отмена разнесения — сторно, строка снова открыта и разносится заново", async () => {
    expect((await call("POST", `/v1/bank-lines/${lines[0].id}/undo`, { by })).json().ok).toBe(true);
    expect((await call("GET", `/v1/invoices/${inv}`)).json().invoice).toMatchObject({ pay_state: "unpaid", due: "36" });
    expect((await call("POST", `/v1/bank-lines/${lines[2].id}/undo`, { by })).json().ok).toBe(true);
    expect((await call("POST", `/v1/bank-lines/${lines[0].id}/match`, { invoice: inv, by })).json().ok).toBe(true);
    expect((await call("GET", `/v1/invoices/${inv}`)).json().invoice).toMatchObject({ pay_state: "paid" });
    expect((await call("DELETE", `/v1/bank-statements/${st}`, { by })).json().code).toBe("statement_has_decisions");
    const s = (await call("GET", `/v1/bank-statements/${st}`)).json().statement.reconciliation;
    expect(s).toMatchObject({ book_balance: "-84", open_lines: 1, open_sum: "-2.5" });
  });
});
