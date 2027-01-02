import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApp } from "../src/app.js";
import { makeDb } from "../src/db.js";
import { purgeTenants } from "../src/core/purge.js";
import { Dec } from "../src/core/money.js";
import { buildEInvoice, einvoiceBlock, looksLikeVatId, parseEndpoint, type EInput } from "../src/core/einvoice.js";
import { readInvoiceE, readSellerSettings } from "../src/core/einvoice-store.js";
import { buildCii, buildZugferdPdf } from "../src/core/zugferd.js";

const D = (v: string) => new Dec(v);
const SELLER = {
  name: "Laden", legalName: "Laden GmbH", regNo: "HRB 1", taxId: "DE123456789", street: "Hauptstr. 1", city: "Berlin", postalCode: "10115", country: "DE",
  contactName: "Anna", contactPhone: "+49 30 1", contactEmail: "a@laden.de", endpointScheme: "EM", endpointId: "r@laden.de", iban: "DE89370400440532013000", accountName: "Laden",
};
const BUYER = { name: "Stadt", country: "DE", city: "Köln", postalCode: "50667", endpointScheme: "0204", endpointId: "991-1-2" };
const INPUT: EInput = {
  profile: "xrechnung", isCredit: false, number: 5, date: "2027-01-02", dueDate: "2027-01-16", unit: "EUR", buyerReference: "991-1-2",
  lines: [{ n: 1, description: "Tee & <Kaffee>", qty: D("3"), taxPercent: D("19"), net: D("30.00") }],
  net: D("30"), tax: D("5.70"), gross: D("35.70"), byRate: [{ percent: D("19"), net: D("30"), tax: D("5.70") }],
  seller: SELLER, buyer: BUYER,
};

describe("правила электронного счёта", () => {
  it("электронный адрес — почта или схема:номер", () => {
    expect(parseEndpoint("rechnung@firma.de")).toEqual({ scheme: "EM", id: "rechnung@firma.de" });
    expect(parseEndpoint("9930:DE123456789")).toEqual({ scheme: "9930", id: "DE123456789" });
    expect(parseEndpoint("em: a@b.de")).toEqual({ scheme: "EM", id: "a@b.de" });
    expect(parseEndpoint("12:abc")).toBeNull();
    expect(parseEndpoint("EM:не почта")).toBeNull();
    expect(parseEndpoint("просто текст")).toBeNull();
  });
  it("номер НДС отличается от внутреннего налогового", () => {
    expect(looksLikeVatId("DE 123 456 789", "DE")).toBe(true);
    expect(looksLikeVatId("EL123456789", "GR")).toBe(true);
    expect(looksLikeVatId("12/345/67890", "DE")).toBe(false);
    expect(looksLikeVatId("ATU12345678", "DE")).toBe(false);
  });
  it("что мешает файлу — по профилю", () => {
    expect(einvoiceBlock(INPUT)).toEqual([]);
    expect(einvoiceBlock({ ...INPUT, profile: "peppol" })).toEqual(["seller_endpoint_peppol"]);
    const bare = { ...INPUT, buyerReference: null, seller: { name: "X" }, buyer: { name: "Y" } };
    expect(einvoiceBlock(bare)).toEqual(["seller_address", "seller_tax", "seller_contact", "seller_endpoint", "payment_missing", "buyer_country", "buyer_address", "buyer_endpoint", "buyer_reference"]);
    // У Peppol контакт, IBAN и индекс с городом не обязательны.
    expect(einvoiceBlock({ ...bare, profile: "peppol" })).toEqual(["seller_address", "seller_tax", "seller_endpoint", "buyer_country", "buyer_endpoint", "buyer_reference"]);
    const zero = { ...INPUT, lines: [{ taxPercent: D("0") }] };
    expect(einvoiceBlock(zero)).toEqual(["zero_category"]);
    expect(einvoiceBlock({ ...zero, zero: { category: "E" as const, reason: null } })).toEqual(["zero_reason"]);
    expect(einvoiceBlock({ ...zero, zero: { category: "K" as const } })).toEqual(["buyer_vat_for_k"]);
    // Кредитовому счёту IBAN не нужен: платит не покупатель.
    expect(einvoiceBlock({ ...INPUT, isCredit: true, seller: { ...SELLER, iban: null } })).toEqual([]);
  });
  it("файл несёт профиль, экранирует текст и раскладывает итоги", () => {
    const x = buildEInvoice(INPUT);
    expect(x).toContain("urn:xeinkauf.de:kosit:xrechnung_3.0");
    expect(x).toContain("Tee &amp; &lt;Kaffee&gt;");
    expect(x).toContain('<cbc:EndpointID schemeID="0204">991-1-2</cbc:EndpointID>');
    expect(x).toContain('<cbc:PayableAmount currencyID="EUR">35.70</cbc:PayableAmount>');
    expect(x).toContain("<cbc:PriceAmount currencyID=\"EUR\">10</cbc:PriceAmount>");
    const cn = buildEInvoice({ ...INPUT, isCredit: true, creditOf: { number: 5, date: "2027-01-02" } });
    expect(cn).toContain("<CreditNote ");
    expect(cn).toContain("<cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>");
    expect(cn).toContain("<cac:InvoiceDocumentReference><cbc:ID>5</cbc:ID>");
    expect(cn).not.toContain("<cbc:DueDate>");
  });
  it("негодные записи настроек читаются как «не задано»", () => {
    expect(readSellerSettings("мусор").endpointId).toBeNull();
    expect(readInvoiceE({ zero: { category: "X" } }).zero).toBeNull();
    expect(readInvoiceE({ zero: { category: "K", reason: "" } }).zero).toEqual({ category: "K", reason: null });
  });
});

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/trientes_books_test(\?|$)/.test(url)) throw new Error("TEST_DATABASE_URL must point at trientes_books_test");
const db = makeDb(url);
const ADMIN = "f".repeat(48);
const app = buildApp({ db, adminKey: ADMIN });
describe("ZUGFeRD (CII внутри PDF/A-3)", () => {
  const Z: EInput = { ...INPUT, profile: "zugferd", buyerReference: null, seller: { ...SELLER, endpointId: null, endpointScheme: null, contactName: null, iban: null }, buyer: { name: "Kunde", country: "DE" } };
  it("профиль EN 16931 не требует адресов сети и номера покупателя", () => {
    expect(einvoiceBlock(Z)).toEqual([]);
    expect(einvoiceBlock({ ...Z, profile: "xrechnung" })).toEqual(expect.arrayContaining(["seller_endpoint", "buyer_endpoint", "buyer_reference"]));
    expect(einvoiceBlock({ ...Z, buyer: { name: "Kunde" } })).toEqual(["buyer_country"]);
  });
  it("CII несёт спецификацию, итоги и дату поставки = дате счёта", () => {
    const x = buildCii(Z);
    expect(x).toContain("<ram:ID>urn:cen.eu:en16931:2017</ram:ID>");
    expect(x).toContain("<ram:GrandTotalAmount>35.70</ram:GrandTotalAmount>");
    expect(x).toContain('<ram:TaxTotalAmount currencyID="EUR">5.70</ram:TaxTotalAmount>');
    expect(x).toContain('<udt:DateTimeString format="102">20270102</udt:DateTimeString></ram:OccurrenceDateTime>');
    expect(x).toContain("Tee &amp; &lt;Kaffee&gt;");
    expect(x).toContain('<ram:ID schemeID="VA">DE123456789</ram:ID>');
    expect(x).not.toContain("PaymentMeans");
  });
  it("PDF/A-3: вложение factur-x.xml, отметка PDF/A и схема fx в XMP", async () => {
    const pdf = Buffer.from(await buildZugferdPdf(Z, buildCii(Z), new Date("2027-01-02T10:00:00Z"))).toString("latin1");
    expect(pdf).toContain("/AFRelationship /Alternative");
    expect(pdf).toContain("/AF [");
    expect(pdf).toContain("(factur-x.xml)");
    expect(pdf).toContain("<pdfaid:part>3</pdfaid:part>");
    expect(pdf).toContain("<fx:ConformanceLevel>EN 16931</fx:ConformanceLevel>");
    expect(pdf).toContain("<xmp:CreateDate>2027-01-02T10:00:00Z</xmp:CreateDate>");
    expect(pdf).toContain("/CreationDate (D:20270102100000Z)");
    expect(pdf).toContain("/S /GTS_PDFA1");
  });
});

let h: Record<string, string>;
const call = (method: string, path: string, payload?: unknown) => app.inject({ method: method as "GET", url: path, headers: h, payload: payload as object });
const by = "Anna";
let customer: string;

const TOOLS = process.env.EINVOICE_TOOLS ?? "/home/dv/trientes-artifacts/einvoice";
const canValidate = existsSync(join(TOOLS, "kosit/validator-1.6.3-standalone.jar"));
const canValidatePdf = existsSync(join(TOOLS, "mustang/Mustang-CLI-2.27.0.jar"));
function validate(body: string | Buffer): string {
  const dir = mkdtempSync(join(tmpdir(), "einv-"));
  const f = join(dir, typeof body === "string" ? "i.xml" : "i.pdf");
  writeFileSync(f, body);
  return execFileSync(join(import.meta.dirname, "../scripts/einvoice-validate.sh"), [f], { env: { ...process.env, EINVOICE_TOOLS: TOOLS }, encoding: "utf8" });
}

beforeAll(async () => {
  await purgeTenants(db, { source: "einv-test" });
  const pk = (await app.inject({ method: "POST", url: "/admin/platform-keys", headers: { authorization: `Bearer ${ADMIN}` }, payload: { name: "t", source: "einv-test" } })).json().key;
  const t = (await app.inject({ method: "POST", url: "/v1/tenants", headers: { authorization: `Bearer ${pk}` }, payload: { externalId: "e1", name: "Laden", country: "DE", baseCurrency: "EUR", profiles: ["trade"], locale: "ru" } })).json().tenant;
  const k = (await app.inject({ method: "POST", url: `/v1/tenants/${t.id}/keys`, headers: { authorization: `Bearer ${pk}` }, payload: { name: "k" } })).json().key;
  h = { authorization: `Bearer ${k}` };
  customer = (await call("POST", "/v1/counterparties", { kind: "CUSTOMER", name: "Kunde AG" })).json().counterparty.id;
}, 30_000);
afterAll(async () => { await purgeTenants(db, { source: "einv-test" }); await app.close(); await db.$disconnect(); });

describe("электронный счёт через API", () => {
  it("называет недостающее, затем отдаёт файл, который проходит валидатор", async () => {
    const inv = (await call("POST", "/v1/invoices", {
      kind: "SALE", counterparty: customer, date: "2026-12-10", dueDate: "2026-12-24", issue: true,
      lines: [{ description: "Tee", qty: "3", price: "10", taxPercent: "19" }, { description: "Lieferung EU", price: "5", taxPercent: "0" }], by,
    })).json().invoice;
    const first = await call("GET", `/v1/invoices/${inv.id}/einvoice?profile=xrechnung`);
    expect(first.statusCode).toBe(409);
    expect(first.json().blocks).toContain("zero_category");
    expect(first.json().blocks).toContain("buyer_endpoint");

    expect((await call("PUT", "/v1/me/requisites", { legalName: "Laden GmbH", taxNumber: "DE123456789", street: "Hauptstr. 1", city: "Berlin", postalCode: "10115" })).statusCode).toBe(200);
    const bank = (await call("POST", "/v1/money-accounts", { kind: "BANK", name: "Sparkasse", unit: "EUR", iban: "DE89370400440532013000" })).json().money_account.id;
    expect((await call("PUT", "/v1/me/einvoice", { endpoint: "ничего" })).json().code).toBe("endpoint_invalid");
    expect((await call("PUT", "/v1/me/einvoice", { contactName: "Anna", contactPhone: "+49 30 1", contactEmail: "a@laden.de", endpoint: "r@laden.de", moneyAccountId: bank, by })).statusCode).toBe(200);
    expect((await call("PUT", `/v1/counterparties/${customer}/einvoice`, { country: "at", city: "Wien", postalCode: "1010", taxId: "ATU12345678", endpoint: "9915:ATU12345678", buyerReference: "PO-7", by })).statusCode).toBe(200);
    expect((await call("PUT", `/v1/invoices/${inv.id}/einvoice`, { zeroCategory: "K", by })).statusCode).toBe(200);

    const ok = await call("GET", `/v1/invoices/${inv.id}/einvoice?profile=xrechnung`);
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["content-disposition"]).toContain("invoice-1-xrechnung.xml");
    const xml = ok.body;
    expect(xml).toContain("<cbc:BuyerReference>PO-7</cbc:BuyerReference>");
    expect(xml).toContain("<cbc:ID>K</cbc:ID>");
    expect(xml).toContain("VATEX-EU-IC");
    expect(xml).toContain('<cbc:TaxAmount currencyID="EUR">5.70</cbc:TaxAmount>');
    if (canValidate) expect(validate(xml)).toContain("ACCEPTABLE");

    // Peppol почту электронным адресом не принимает.
    expect((await call("GET", `/v1/invoices/${inv.id}/einvoice?profile=peppol`)).json().blocks).toEqual(["seller_endpoint_peppol"]);
    expect((await call("PUT", "/v1/me/einvoice", { contactName: "Anna", contactPhone: "+49 30 1", contactEmail: "a@laden.de", endpoint: "9930:DE123456789", moneyAccountId: bank, by })).statusCode).toBe(200);
    const pe = await call("GET", `/v1/invoices/${inv.id}/einvoice?profile=peppol`);
    expect(pe.statusCode).toBe(200);
    if (canValidate) expect(validate(pe.body)).not.toMatch(/fatal=[1-9]/);

    const cn = (await call("POST", `/v1/invoices/${inv.id}/credit-notes`, { issue: true, date: "2026-12-12", lines: [{ description: "Tee zurück", price: "10", taxPercent: "19" }], by })).json().invoice;
    const cx = await call("GET", `/v1/invoices/${cn.id}/einvoice?profile=xrechnung`);
    expect(cx.statusCode).toBe(200);
    expect(cx.body).toContain("<cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>");
    if (canValidate) expect(validate(cx.body)).toContain("ACCEPTABLE");

    // ZUGFeRD: PDF/A-3 с CII внутри; электронных адресов и номера покупателя не требует.
    const zf = await call("GET", `/v1/invoices/${inv.id}/einvoice?profile=zugferd`);
    expect(zf.statusCode).toBe(200);
    expect(zf.headers["content-type"]).toBe("application/pdf");
    expect(zf.headers["content-disposition"]).toContain("invoice-1-zugferd.pdf");
    expect(zf.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    if (canValidatePdf) expect(validate(zf.rawPayload)).toContain("PDFA=valid XML=valid");
    const zc = await call("GET", `/v1/invoices/${cn.id}/einvoice?profile=zugferd`);
    expect(zc.headers["content-disposition"]).toContain("credit-note-1-zugferd.pdf");
    if (canValidatePdf) expect(validate(zc.rawPayload)).toContain("PDFA=valid XML=valid");
    expect((await call("GET", `/v1/invoices/${inv.id}/einvoice?profile=ebinterface`)).json().code).toBe("profile_invalid");
    expect((await call("GET", "/v1/invoices/nonexistent00000000000/einvoice")).statusCode).toBe(404);
  }, 120_000);

  it("черновик и счёт поставщика файлом не становятся", async () => {
    const draft = (await call("POST", "/v1/invoices", { kind: "SALE", counterparty: customer, lines: [{ description: "X", price: "1", taxPercent: "19" }], by })).json().invoice;
    expect((await call("GET", `/v1/invoices/${draft.id}/einvoice`)).json().blocks).toContain("not_issued");
  });
});
