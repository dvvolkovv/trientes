import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { SEED_PACKS } from "../src/country/seed.js";
import { checkLineCode, deriveTaxCodes, effectiveTaxCodes, inferTaxCode, parseTaxCode, readTaxCodes } from "../src/country/tax-codes.js";
import { TAX_CODE_WORD_KEYS } from "../src/panel/tax-code-words.js";

describe("налоговые коды — чистые правила", () => {
  it("разбор: вид, ставка по виду, даты, код", () => {
    expect(parseTaxCode({ code: "n20", kind: "STANDARD", rate: "20" })).toMatchObject({ ok: true, value: { code: "N20", rate: 20, direction: "BOTH" } });
    expect(parseTaxCode({ code: "EX", kind: "EXEMPT", rate: 0 })).toEqual({ ok: false, code: "tax_code_rate_not_allowed" });
    expect(parseTaxCode({ code: "EX", kind: "EXEMPT" })).toMatchObject({ ok: true, value: { rate: null } });
    expect(parseTaxCode({ code: "Z", kind: "ZERO" })).toMatchObject({ ok: true, value: { rate: 0 } });
    expect(parseTaxCode({ code: "RC", kind: "REVERSE_CHARGE" })).toEqual({ ok: false, code: "tax_code_rate_required" });
    expect(parseTaxCode({ code: "X", kind: "STANDARD", rate: "4,95" })).toMatchObject({ ok: true, value: { rate: 4.95 } });
    expect(parseTaxCode({ code: "X", kind: "STANDARD", rate: "4.955" })).toEqual({ ok: false, code: "tax_code_rate_invalid" });
    expect(parseTaxCode({ code: "X", kind: "STANDARD", rate: 20, from: "2026-07-01", to: "2026-01-01" })).toEqual({ ok: false, code: "tax_code_date_invalid" });
    expect(parseTaxCode({ code: "-X", kind: "STANDARD", rate: 20 })).toEqual({ ok: false, code: "tax_code_invalid" });
    expect(parseTaxCode({ code: "X", kind: "WHATEVER" })).toEqual({ ok: false, code: "tax_code_kind_invalid" });
  });

  it("набор из ставок: по коду на ставку, освобождение, ЕС и обратное начисление по наибольшей", () => {
    const d = deriveTaxCodes([{ rate: 23 }, { rate: 6 }, { rate: 0 }, { rate: 4.9, from: "2026-07-01" }]);
    expect(d.map((c) => [c.code, c.kind, c.rate])).toEqual([
      ["V23", "STANDARD", 23], ["V6", "REDUCED", 6], ["V4_9-2026", "REDUCED", 4.9], ["V0", "ZERO", 0],
      ["EX", "EXEMPT", null], ["IC", "INTRA_EU_SUPPLY", null], ["IA", "INTRA_EU_ACQUISITION", 23], ["RC", "REVERSE_CHARGE", 23],
    ]);
    expect(deriveTaxCodes([])).toEqual([]);
  });

  it("свой код сильнее кода страны, отключение оставляет код видимым", () => {
    const pack = readTaxCodes([{ code: "N20", kind: "STANDARD", rate: 20 }, { code: "R10", kind: "REDUCED", rate: 10 }]);
    const e = effectiveTaxCodes(pack, false, [
      { code: "R10", data: null, disabled: true },
      { code: "N20", data: { code: "N20", kind: "STANDARD", rate: 20, name: "mine" }, disabled: false },
      { code: "MY5", data: { code: "MY5", kind: "REDUCED", rate: 5 }, disabled: false },
    ]);
    expect(e.map((c) => [c.code, c.from_, c.disabled, c.overridesPack])).toEqual([["N20", "own", false, true], ["R10", "pack", true, false], ["MY5", "own", false, false]]);
  });

  it("угадывание по ставке — только единственный код внутреннего оборота на дату", () => {
    const codes = effectiveTaxCodes(readTaxCodes(SEED_PACKS.find((p) => p.country === "AT")!.taxCodes), false, []);
    expect(inferTaxCode(codes, 20, "OUTPUT", "2026-12-01")).toBe("N20");
    expect(inferTaxCode(codes, 4.9, "OUTPUT", "2026-06-30")).toBeNull();
    expect(inferTaxCode(codes, 4.9, "OUTPUT", "2026-07-01")).toBe("R4_9");
    expect(inferTaxCode(codes, 7, "OUTPUT", "2026-12-01")).toBeNull();
    const twin = effectiveTaxCodes(readTaxCodes([{ code: "A", kind: "STANDARD", rate: 20 }, { code: "B", kind: "REDUCED", rate: 20 }]), false, []);
    expect(inferTaxCode(twin, 20, "OUTPUT", "2026-12-01")).toBeNull();
  });

  it("код у строки: со ставкой — на строке налога, без налога — на строке оборота", () => {
    const codes = effectiveTaxCodes(readTaxCodes(SEED_PACKS.find((p) => p.country === "AT")!.taxCodes), false, [{ code: "R13", data: null, disabled: true }]);
    const at = (c: string, taxAccount: boolean, rate: number | null = null) => checkLineCode(codes, c, "2026-12-01", { taxAccount, rate });
    expect(at("n20", true)).toEqual({ ok: true, code: "N20", rate: 20 });
    expect(at("N20", true, 10)).toEqual({ ok: false, code: "tax_code_rate_mismatch" });
    expect(at("EX", true)).toEqual({ ok: false, code: "tax_code_no_rate" });
    expect(at("EX", false)).toEqual({ ok: true, code: "EX", rate: null });
    expect(at("N20", false)).toEqual({ ok: false, code: "tax_code_needs_tax_line" });
    expect(at("R13", true)).toEqual({ ok: false, code: "tax_code_disabled" });
    expect(checkLineCode(codes, "R4_9", "2026-06-30", { taxAccount: true, rate: null })).toEqual({ ok: false, code: "tax_code_inactive" });
    expect(at("NOPE", true)).toEqual({ ok: false, code: "tax_code_unknown" });
  });

  it("посев: коды Австрии и Германии проходят разбор, у каждого источник", () => {
    for (const cc of ["AT", "DE"]) {
      const raw = SEED_PACKS.find((p) => p.country === cc)!.taxCodes!;
      expect(readTaxCodes(raw).length).toBe(raw.length);
      expect(raw.every((c) => c.source?.startsWith("https://") && c.name.en && c.name.ru)).toBe(true);
    }
  });

  it("слова страницы: у каждого вида и направления есть подпись на обоих языках", () => {
    for (const L of [TAX_CODE_WORD_KEYS.EN, TAX_CODE_WORD_KEYS.RU]) {
      for (const k of ["STANDARD", "REDUCED", "ZERO", "EXEMPT", "REVERSE_CHARGE", "INTRA_EU_SUPPLY", "INTRA_EU_ACQUISITION", "IMPORT", "EXPORT", "OUT_OF_SCOPE"]) expect(L[`k_${k}`]).toBeTruthy();
      for (const k of ["OUTPUT", "INPUT", "BOTH"]) expect(L[`d_${k}`]).toBeTruthy();
    }
    expect(Object.keys(TAX_CODE_WORD_KEYS.EN).sort()).toEqual(Object.keys(TAX_CODE_WORD_KEYS.RU).sort());
  });
});

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "t".repeat(48);
const A = { authorization: `Bearer ${ADMIN}` };
const app = buildApp({ db, adminKey: ADMIN });
let pk = "";
const tenant = async (externalId: string, country: string) => {
  const t = (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId, name: externalId, country, baseCurrency: "EUR", profiles: ["trade"], locale: "ru" } })).json().tenant;
  const k = (await app.inject({ method: "POST", url: `/v1/tenants/${t.id}/keys`, headers: { authorization: `Bearer ${pk}` }, payload: { name: "k" } })).json().key;
  const h = { authorization: `Bearer ${k}` };
  return (method: string, path: string, payload?: unknown) => app.inject({ method: method as "GET", url: path, headers: h, payload: payload as object });
};

beforeAll(async () => {
  await purgeTenants(db, { source: "taxcode-test" });
  await db.countryPack.deleteMany({});
  await app.inject({ method: "POST", url: "/admin/country-packs/seed", headers: A });
  pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: A, payload: { name: "t", source: "taxcode-test" } })).json().key;
});
afterAll(async () => { await purgeTenants(db, { source: "taxcode-test" }); await db.countryPack.deleteMany({}); await app.close(); await db.$disconnect(); });

describe("налоговые коды в журнале и сводке", () => {
  it("угадывание, названный код, освобождённая продажа и сводка по кодам", async () => {
    const call = await tenant("at1", "AT");
    const book = (await call("GET", "/v1/tax-codes")).json();
    expect(book.pack_source).toBe("pack");
    expect(book.codes.find((c: { code: string }) => c.code === "N20").name).toBe("Основная ставка 20 %");
    // Счёт на 20 %: код N20 встаёт сам.
    const cust = (await call("POST", "/v1/counterparties", { kind: "CUSTOMER", name: "Ромашка" })).json().counterparty.id;
    await call("POST", "/v1/invoices", { kind: "SALE", counterparty: cust, date: "2026-12-03", issue: true, lines: [{ description: "Чай", price: "100", taxPercent: "20" }], by: "Анна" });
    // Названный код даёт ставку строке налога.
    const r10 = (await call("POST", "/v1/entries", { date: "2026-12-04", lines: [
      { accountKey: "receivables", side: "D", amount: "11" }, { accountKey: "sales", side: "C", amount: "10" },
      { accountKey: "vat_output", side: "C", amount: "1", taxCode: "R10", taxBase: "10" }] })).json();
    expect(r10.entry.lines[2]).toMatchObject({ tax_rate: "10", tax_code: "R10" });
    // Освобождённая продажа: код у строки выручки.
    expect((await call("POST", "/v1/entries", { date: "2026-12-05", lines: [
      { accountKey: "receivables", side: "D", amount: "50" }, { accountKey: "sales", side: "C", amount: "50", taxCode: "EX" }] })).json().ok).toBe(true);
    // Отказы.
    const bad = async (lines: unknown[]) => (await call("POST", "/v1/entries", { date: "2026-12-05", lines })).json().code;
    expect(await bad([{ accountKey: "receivables", side: "D", amount: "5" }, { accountKey: "vat_output", side: "C", amount: "5", taxCode: "EX", taxBase: "5" }])).toBe("tax_code_no_rate");
    expect(await bad([{ accountKey: "receivables", side: "D", amount: "5" }, { accountKey: "sales", side: "C", amount: "5", taxCode: "N20" }])).toBe("tax_code_needs_tax_line");
    expect(await bad([{ accountKey: "receivables", side: "D", amount: "5" }, { accountKey: "vat_output", side: "C", amount: "5", taxCode: "N20", taxRate: "10", taxBase: "50" }])).toBe("tax_code_rate_mismatch");
    expect(await bad([{ accountKey: "receivables", side: "D", amount: "5" }, { accountKey: "vat_output", side: "C", amount: "5", taxCode: "ZZ9", taxBase: "5" }])).toBe("tax_code_unknown");
    expect(await bad([{ accountKey: "receivables", side: "D", amount: "5" }, { accountKey: "vat_output", side: "C", amount: "5", taxCode: "N20" }])).toBe("tax_rate_pair");

    const v = (await call("GET", "/v1/reports/vat?period=2026-12")).json();
    expect(v.codes.map((c: { code: string; direction: string; base: string; tax: string }) => [c.code, c.direction, c.base, c.tax]))
      .toEqual([["EX", "output", "50", "0"], ["N20", "output", "100", "20"], ["R10", "output", "10", "1"]]);
    expect(v.uncoded_tax_lines).toBe(0);
  });

  it("отключённый код не угадывается, свой код заводится и убирается", async () => {
    const call = await tenant("at2", "AT");
    expect((await call("POST", "/v1/tax-codes/N20/disable")).json().ok).toBe(true);
    const e = (await call("POST", "/v1/entries", { date: "2026-12-04", lines: [
      { accountKey: "receivables", side: "D", amount: "12" }, { accountKey: "vat_output", side: "C", amount: "12", taxRate: "20", taxBase: "60" }] })).json();
    expect(e.entry.lines[1].tax_code).toBeNull();
    expect((await call("GET", "/v1/reports/vat?period=2026-12")).json().uncoded_tax_lines).toBe(1);
    expect((await call("PUT", "/v1/tax-codes/mine20", { kind: "STANDARD", rate: 20, name: "Моя" })).json().code).toBe("MINE20");
    expect((await call("PUT", "/v1/tax-codes/bad", { kind: "EXEMPT", rate: 5 })).json().code).toBe("tax_code_rate_not_allowed");
    const codes = (await call("GET", "/v1/tax-codes")).json().codes;
    expect(codes.find((c: { code: string }) => c.code === "N20").disabled).toBe(true);
    expect(codes.find((c: { code: string }) => c.code === "MINE20").origin).toBe("own");
    expect((await call("DELETE", "/v1/tax-codes/MINE20")).json().ok).toBe(true);
    expect((await call("DELETE", "/v1/tax-codes/N20")).json().code).toBe("tax_code_unknown");
    expect((await call("POST", "/v1/tax-codes/N20/enable")).json().ok).toBe(true);
    expect((await call("GET", "/v1/tax-codes")).json().codes.find((c: { code: string }) => c.code === "N20").disabled).toBe(false);
  });

  it("страна без своих кодов — набор из ставок; правка кодов страны снимает подпись", async () => {
    const call = await tenant("pt1", "PT");
    const b = (await call("GET", "/v1/tax-codes")).json();
    expect(b.pack_source).toBe("derived");
    expect(b.codes.map((c: { code: string }) => c.code)).toContain("V23");
    await app.inject({ method: "POST", url: "/admin/country-packs/PT/verify", headers: A, payload: { verified_by: "Консультант" } });
    const put = await app.inject({ method: "PUT", url: "/admin/country-packs/PT/tax-codes", headers: A, payload: { codes: [{ code: "S23", kind: "STANDARD", rate: 23 }, { code: "S23", kind: "STANDARD", rate: 23 }] } });
    expect(put.json()).toMatchObject({ code: "tax_code_duplicate", index: 1 });
    expect((await app.inject({ method: "PUT", url: "/admin/country-packs/PT/tax-codes", headers: A, payload: { codes: [{ code: "S23", kind: "STANDARD", rate: 23 }] } })).json().count).toBe(1);
    const pack = (await app.inject({ method: "GET", url: "/admin/country-packs/PT", headers: A })).json().pack;
    expect(pack.status).toBe("DRAFT");
    expect(pack.tax_codes.map((c: { code: string }) => c.code)).toEqual(["S23"]);
    expect((await call("GET", "/v1/tax-codes")).json().pack_source).toBe("pack");
  });
});
