import { describe, expect, it } from "vitest";
import { Dec } from "../src/core/money.js";
import {
  buildDatev, buildLedgerCsv, buildSaft, encodeCp1252, formatBlock, pairLines, parseRequisites, parseSettings, readSettings, saftBlock,
  type ExpEntry, type ExpLine,
} from "../src/core/ledger-formats.js";

const L = (code: string, side: "D" | "C", v: string, type: ExpLine["type"] = "ASSET", memo: string | null = null): ExpLine =>
  ({ code, name: `Acc ${code}`, type, side, base: new Dec(v), memo });
const sale: ExpEntry = { number: 7, date: "2026-12-14", memo: "Sale No. 7", isReversal: false,
  lines: [L("16", "D", "120"), L("41", "C", "100", "INCOME"), L("22", "C", "20", "LIABILITY")] };
const codes = new Set(["16", "41", "22", "51", "17"]);

describe("деление проводки на пары", () => {
  it("один дебет против двух кредитов — две пары по своим суммам", () => {
    const p = pairLines(sale.lines).map((x) => [x.debit, x.credit, x.amount.toString()]);
    expect(p).toEqual([["16", "41", "100"], ["16", "22", "20"]]);
  });
  it("много против многих сходится, отрицательная строка уходит на другую сторону", () => {
    const p = pairLines([L("A", "D", "30"), L("B", "D", "70"), L("C", "C", "50"), L("D", "C", "40"), L("E", "D", "-10")]);
    expect(p.map((x) => `${x.debit}>${x.credit}:${x.amount}`)).toEqual(["A>C:30", "B>C:20", "B>D:40", "B>E:10"]);
  });
});

describe("настройки", () => {
  it("DATEV: номера консультанта и клиента в пределах, длины счетов одинаковы", () => {
    const base = { chart: "SKR03", advisor: "29098", client: "55003", fiscalStartMonth: "1" };
    expect(parseSettings("datev", { ...base, advisor: "999", accounts: {} }, codes)).toMatchObject({ ok: false, reason: "advisor_invalid" });
    expect(parseSettings("datev", { ...base, accounts: { "16": "1400", "41": "82000" } }, codes)).toMatchObject({ ok: false, reason: "account_length" });
    expect(parseSettings("datev", { ...base, accounts: { "16": "14x0" } }, codes)).toMatchObject({ ok: false, reason: "account_invalid", account: "16" });
    const ok = parseSettings("datev", { ...base, accounts: { "16": "1400", "41": "8200", "99": "1234" } }, codes);
    expect(ok.ok && ok.value.accounts).toEqual({ "16": "1400", "41": "8200" });
  });
  it("Xero требует имя ставки, негодная запись в базе — «настроек нет»", () => {
    expect(parseSettings("xero", { dateFormat: "DMY", taxRate: "", accounts: {} }, codes)).toMatchObject({ ok: false, reason: "tax_rate_invalid" });
    expect(readSettings({ xero: { dateFormat: "XYZ", accounts: {} }, quickbooks: { dateFormat: "MDY", accounts: { "16": "AR" } } }))
      .toEqual({ quickbooks: { dateFormat: "MDY", accounts: { "16": "AR" } } });
  });
  it("реквизиты: ссылка — отказ, пустое — null", () => {
    expect(parseRequisites({ legalName: "https://x.y" })).toMatchObject({ ok: false, field: "legalName" });
    expect(parseRequisites({ taxNumber: " ATU123 " })).toMatchObject({ ok: true, value: { taxNumber: "ATU123", city: null } });
  });
});

describe("правило выгрузки — одно на экран и на файл", () => {
  const settings = readSettings({ datev: { chart: "SKR03", advisor: 29098, client: 55003, fiscalStartMonth: 1, accounts: { "16": "1400", "41": "8200" } } });
  it("называет не сопоставленные счета", () => {
    expect(formatBlock("datev", { settings, baseCurrency: "EUR", entries: [sale], from: "2026-12-01", to: "2026-12-31" }))
      .toEqual({ reason: "accounts_missing", accounts: ["22"] });
  });
  it("не евро, переход года, нет настроек", () => {
    expect(formatBlock("datev", { settings, baseCurrency: "CHF", entries: [sale], from: "2026-12-01", to: "2026-12-31" })).toEqual({ reason: "currency_not_eur" });
    expect(formatBlock("datev", { settings, baseCurrency: "EUR", entries: [sale], from: "2026-12-01", to: "2027-01-05" })).toEqual({ reason: "crosses_fiscal_year" });
    expect(formatBlock("xero", { settings, baseCurrency: "EUR", entries: [sale], from: "2026-12-01", to: "2026-12-31" })).toEqual({ reason: "settings_missing" });
  });
  it("SAF-T: нужна страна и номер", () => {
    const req = { legalName: null, registrationNumber: null, taxNumber: null, street: null, city: null, postalCode: null };
    expect(saftBlock({ country: "AT", req, baseCurrency: "EUR", entries: [sale] })).toEqual({ reason: "registration_missing" });
    expect(saftBlock({ country: null, req: { ...req, taxNumber: "1" }, baseCurrency: "EUR", entries: [sale] })).toEqual({ reason: "country_missing" });
  });
});

describe("файлы", () => {
  it("DATEV: пары, S, дата ДДММ, кириллица заменена, кодировка 1252", () => {
    const f = buildDatev({ entries: [{ ...sale, memo: "Продажа № 7" }], settings: { chart: "SKR03", advisor: 29098, client: 55003, fiscalStartMonth: 1, accounts: { "16": "1400", "41": "8200", "22": "1776" } },
      from: "2026-12-01", to: "2026-12-31", now: new Date("2026-12-31T10:00:00Z"), tenantName: "Café Wien" });
    const rows = f.body.split("\r\n");
    expect(rows[0].startsWith('"EXTF";700;21;"Buchungsstapel"')).toBe(true);
    expect(rows[0]).toContain(";29098;55003;20260101;4;20261201;20261231;");
    expect(f.lines).toBe(2);
    expect(rows[2].split(";").slice(0, 14)).toEqual(["100,00", '"S"', '"EUR"', "", "", "", "1400", "8200", "", "1412", '"TB7"', "", "", '"Buchung 7"']);
    expect(rows[3].startsWith("20,00;")).toBe(true);
    expect(encodeCp1252("Café €")).toEqual(Buffer.from([0x43, 0x61, 0x66, 0xe9, 0x20, 0x80]));
  });
  it("Xero: дебет плюсом, кредит минусом, у каждой строки ставка", () => {
    const f = buildLedgerCsv("xero", { entries: [sale], settings: { dateFormat: "DMY", taxRate: "No VAT", accounts: { "16": "610", "41": "200", "22": "820" } } });
    const rows = f.body.trim().split("\r\n");
    expect(rows[1]).toBe("Sale No. 7,14/12/2026,Sale No. 7,610,No VAT,120.00,,,,");
    expect(rows[2]).toBe("Sale No. 7,14/12/2026,Sale No. 7,200,No VAT,-100.00,,,,");
    expect(f).toMatchObject({ journals: 1, lines: 3 });
  });
  it("QuickBooks: два столбца без знака, номер проводки TB-N", () => {
    const f = buildLedgerCsv("quickbooks", { entries: [sale], settings: { dateFormat: "MDY", accounts: { "16": "Accounts Receivable", "41": "Sales", "22": "VAT" } } });
    expect(f.body.trim().split("\r\n")[3]).toBe("TB-7,12/14/2026,VAT,,20.00,Sale No. 7");
  });
  it("SAF-T: наш план, итоги дебета и кредита равны, XML экранирован", () => {
    const f = buildSaft({ entries: [sale], tenantName: "A & B", country: "AT", req: { legalName: null, registrationNumber: "FN 1", taxNumber: null, street: null, city: null, postalCode: null },
      baseCurrency: "EUR", from: "2026-12-01", to: "2026-12-31", now: new Date("2026-12-31T00:00:00Z") });
    expect(f.body).toContain("<Name>A &amp; B</Name>");
    expect(f.body).toContain("<TotalDebit>120.00</TotalDebit>");
    expect(f.body).toContain("<TotalCredit>120.00</TotalCredit>");
    expect(f.body).toContain("<AccountID>41</AccountID>");
    expect(f).toMatchObject({ transactions: 1, lines: 3 });
  });
});

import { mergeSourceRequisites } from "../src/core/ledger-formats.js";

describe("реквизиты от источника (слайс KT)", () => {
  const empty = { legalName: null, registrationNumber: null, taxNumber: null, street: null, city: null, postalCode: null };
  it("пишет пустые и свои поля, чужую правку не трогает, пустое стирает только своё", () => {
    const a = mergeSourceRequisites(empty, [], { legalName: "Café GmbH", taxNumber: "ATU1", city: "Wien" });
    expect(a.changed).toEqual(["legalName", "taxNumber", "city"]);
    expect(a.fromSource).toEqual(["legalName", "taxNumber", "city"]);
    // Организация поправила город в панели — он уже не источника.
    const own = { ...a.value, city: "Vienna" };
    const b = mergeSourceRequisites(own, ["legalName", "taxNumber"], { legalName: "Café Neu GmbH", taxNumber: null, city: "Wien" });
    expect(b.value).toMatchObject({ legalName: "Café Neu GmbH", taxNumber: null, city: "Vienna" });
    expect(b.fromSource).toEqual(["legalName"]);
    expect(mergeSourceRequisites(b.value, b.fromSource, { legalName: "Café Neu GmbH" }).changed).toEqual([]);
  });
});
