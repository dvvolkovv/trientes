import { Dec } from "./money.js";
import { xmlText } from "./ledger-formats.js";

// Электронный счёт EN 16931 в синтаксисе UBL 2.1 (слайс LG). Два профиля одного файла:
// XRechnung 3.0 (Германия, госзаказчики и B2B с 2025–2028) и Peppol BIS Billing 3.0
// (Австрия e-rechnung.gv.at, остальной ЕС). Своей арифметики нет: суммы — итоги счёта,
// посчитанные `invoiceTotals` при выставлении; файл их только раскладывает.
//
// Чего в файле нет и почему: единица количества — всегда C62 («штука»: у строки счёта
// единицы нет), скидок и надбавок по строке нет (их нет в счёте), вложений нет.

export type EProfile = "xrechnung" | "peppol" | "zugferd";
export const E_PROFILES: readonly EProfile[] = ["xrechnung", "peppol", "zugferd"];
/** Профили файлом UBL; ZUGFeRD — PDF/A-3 с CII внутри (`zugferd.ts`, слайс LH). */
export const UBL_PROFILES: readonly EProfile[] = ["xrechnung", "peppol"];

/** Категория налога строк 0 % (UNCL 5305): ставкой «ноль» не сказать, почему налога нет. */
export type ZeroCategory = "Z" | "E" | "AE" | "K" | "G";
export const ZERO_CATEGORIES: readonly ZeroCategory[] = ["Z", "E", "AE", "K", "G"];
/** Код причины освобождения (VATEX) там, где он однозначен. */
export const VATEX: Partial<Record<ZeroCategory, string>> = { AE: "VATEX-EU-AE", K: "VATEX-EU-IC", G: "VATEX-EU-G" };

export type EParty = {
  name: string;
  legalName?: string | null;
  regNo?: string | null;
  taxId?: string | null;
  street?: string | null;
  city?: string | null;
  postalCode?: string | null;
  country?: string | null;
  endpointScheme?: string | null;
  endpointId?: string | null;
};

export type ESeller = EParty & {
  contactName?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  iban?: string | null;
  accountName?: string | null;
};

export type ELine = { n: number; description: string; qty: Dec; taxPercent: Dec; net: Dec };

export type EInput = {
  profile: EProfile;
  isCredit: boolean;
  number: number;
  creditOf?: { number: number; date: string } | null;
  date: string;
  dueDate: string;
  unit: string;
  note?: string | null;
  buyerReference?: string | null;
  zero?: { category: ZeroCategory; reason?: string | null } | null;
  lines: ELine[];
  net: Dec;
  tax: Dec;
  gross: Dec;
  byRate: { percent: Dec; net: Dec; tax: Dec }[];
  seller: ESeller;
  buyer: EParty;
};

export type EBlock =
  | "not_sale" | "not_issued" | "seller_name" | "seller_address" | "seller_tax" | "seller_contact"
  | "seller_endpoint" | "payment_missing" | "buyer_address" | "buyer_country" | "buyer_endpoint"
  | "seller_endpoint_peppol" | "buyer_endpoint_peppol"
  | "buyer_reference" | "zero_category" | "zero_reason" | "buyer_vat_for_k" | "seller_vat_for_k";

const EAS = /^(EM|\d{4})$/;

/** Электронный адрес из строки человека: «почта», «схема:номер». Негодное — null. */
export function parseEndpoint(raw: string | null | undefined): { scheme: string; id: string } | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  const m = /^([A-Za-z]{2}|\d{4})\s*:\s*(\S.{0,199})$/.exec(v);
  if (m) {
    const scheme = m[1].toUpperCase();
    if (!EAS.test(scheme)) return null;
    if (scheme === "EM" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m[2])) return null;
    return { scheme, id: m[2].trim() };
  }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 200) return { scheme: "EM", id: v };
  return null;
}

export const endpointText = (scheme?: string | null, id?: string | null) =>
  !scheme || !id ? "" : scheme === "EM" ? id : `${scheme}:${id}`;

/** Номер НДС, а не внутренний налоговый номер: две буквы страны (у Греции EL) и знаки. */
export function looksLikeVatId(v: string | null | undefined, country?: string | null): boolean {
  const s = (v ?? "").replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{2}[A-Z0-9]{2,13}$/.test(s)) return false;
  const p = s.slice(0, 2);
  return !country || p === country || (country === "GR" && p === "EL");
}

export const filled = (v: string | null | undefined) => !!v && v.trim().length > 0;

/** Чего не хватает, чтобы файл прошёл правила профиля. Пусто — можно выгружать. */
export function einvoiceBlock(i: Omit<EInput, "net" | "tax" | "gross" | "byRate" | "lines" | "number"> & { lines: { taxPercent: Dec }[] }): EBlock[] {
  const out: EBlock[] = [];
  const s = i.seller, b = i.buyer, xr = i.profile === "xrechnung";
  // У ZUGFeRD (профиль EN 16931) электронных адресов и номера покупателя ядро стандарта не
  // требует: это требования XRechnung (BR-DE-15) и Peppol (R003, R020): файл едет внутри PDF.
  const net = i.profile !== "zugferd";
  if (!filled(s.legalName) && !filled(s.name)) out.push("seller_name");
  if (!filled(s.country) || (xr && (!filled(s.city) || !filled(s.postalCode)))) out.push("seller_address");
  if (!filled(s.taxId)) out.push("seller_tax");
  if (xr && (!filled(s.contactName) || !filled(s.contactPhone) || !filled(s.contactEmail))) out.push("seller_contact");
  if (net && !filled(s.endpointId)) out.push("seller_endpoint");
  // Peppol (PEPPOL-EN16931-CL008) почту электронным адресом не принимает: нужен номер
  // участника сети — 9915 (номер НДС Австрии), 9930 (Германии), 0088 (GLN)…
  else if (net && !xr && s.endpointScheme === "EM") out.push("seller_endpoint_peppol");
  if (xr && !i.isCredit && !filled(s.iban)) out.push("payment_missing");
  if (!filled(b.country)) out.push("buyer_country");
  if (xr && (!filled(b.city) || !filled(b.postalCode))) out.push("buyer_address");
  if (net && !filled(b.endpointId)) out.push("buyer_endpoint");
  else if (net && !xr && b.endpointScheme === "EM") out.push("buyer_endpoint_peppol");
  if (net && !filled(i.buyerReference)) out.push("buyer_reference");
  if (i.lines.some((l) => l.taxPercent.isZero())) {
    if (!i.zero) out.push("zero_category");
    else if (i.zero.category === "E" && !filled(i.zero.reason)) out.push("zero_reason");
    else if (i.zero.category === "K") {
      if (!looksLikeVatId(b.taxId, b.country)) out.push("buyer_vat_for_k");
      if (!looksLikeVatId(s.taxId, s.country)) out.push("seller_vat_for_k");
    }
  }
  return out;
}

const a2 = (v: Dec) => v.toFixed(2);
/** Цена за единицу без налога: из суммы строки, без хвостовых нулей (до 6 знаков). */
export const unitPrice = (net: Dec, qty: Dec) => net.div(qty).toDecimalPlaces(6).toString();

function el(name: string, v: string | null | undefined, attrs = ""): string {
  return v === null || v === undefined || v === "" ? "" : `<${name}${attrs}>${xmlText(v)}</${name}>`;
}

function party(p: EParty & Partial<ESeller>, seller: boolean): string {
  const vat = looksLikeVatId(p.taxId, p.country);
  const tax = filled(p.taxId)
    ? vat
      ? `<cac:PartyTaxScheme>${el("cbc:CompanyID", p.taxId!.replace(/\s/g, "").toUpperCase())}<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>`
      : seller
        ? `<cac:PartyTaxScheme>${el("cbc:CompanyID", p.taxId!.trim())}<cac:TaxScheme><cbc:ID>FC</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>`
        : ""
    : "";
  const contact = seller && (filled(p.contactName) || filled(p.contactPhone) || filled(p.contactEmail))
    ? `<cac:Contact>${el("cbc:Name", p.contactName)}${el("cbc:Telephone", p.contactPhone)}${el("cbc:ElectronicMail", p.contactEmail)}</cac:Contact>`
    : "";
  return `<cac:Party>`
    + (filled(p.endpointId) ? el("cbc:EndpointID", p.endpointId!.trim(), ` schemeID="${xmlText(p.endpointScheme ?? "EM")}"`) : "")
    + `<cac:PostalAddress>${el("cbc:StreetName", p.street)}${el("cbc:CityName", p.city)}${el("cbc:PostalZone", p.postalCode)}<cac:Country>${el("cbc:IdentificationCode", p.country)}</cac:Country></cac:PostalAddress>`
    + tax
    + `<cac:PartyLegalEntity>${el("cbc:RegistrationName", filled(p.legalName) ? p.legalName : p.name)}${el("cbc:CompanyID", p.regNo)}</cac:PartyLegalEntity>`
    + contact
    + `</cac:Party>`;
}

export function category(percent: Dec, zero: EInput["zero"]): ZeroCategory | "S" {
  return percent.isZero() ? (zero?.category ?? "Z") : "S";
}

function taxCategory(tag: "cac:TaxCategory" | "cac:ClassifiedTaxCategory", percent: Dec, zero: EInput["zero"], withReason: boolean): string {
  const c = category(percent, zero);
  const reason = withReason && c !== "S" && c !== "Z"
    ? el("cbc:TaxExemptionReasonCode", VATEX[c]) + el("cbc:TaxExemptionReason", zero?.reason)
    : "";
  return `<${tag}><cbc:ID>${c}</cbc:ID><cbc:Percent>${percent.toFixed(2)}</cbc:Percent>${reason}<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></${tag}>`;
}

export const CUSTOMIZATION: Record<EProfile, string> = {
  xrechnung: "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0",
  peppol: "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0",
  zugferd: "urn:cen.eu:en16931:2017",
};
const PEPPOL_PROFILE = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0";

/** Файл UBL 2.1: Invoice (380) или CreditNote (381). Проверки — заранее, `einvoiceBlock`. */
export function buildEInvoice(i: EInput): string {
  const root = i.isCredit ? "CreditNote" : "Invoice";
  const cur = ` currencyID="${xmlText(i.unit)}"`;
  const ns = i.isCredit
    ? 'xmlns="urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2"'
    : 'xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"';
  const k = i.zero?.category === "K" && i.lines.some((l) => l.taxPercent.isZero());
  const subtotals = i.byRate.map((g) => `<cac:TaxSubtotal><cbc:TaxableAmount${cur}>${a2(g.net)}</cbc:TaxableAmount><cbc:TaxAmount${cur}>${a2(g.tax)}</cbc:TaxAmount>${taxCategory("cac:TaxCategory", g.percent, i.zero, true)}</cac:TaxSubtotal>`).join("");
  const lineTag = i.isCredit ? "cac:CreditNoteLine" : "cac:InvoiceLine";
  const qtyTag = i.isCredit ? "cbc:CreditedQuantity" : "cbc:InvoicedQuantity";
  const lines = i.lines.map((l) => `<${lineTag}><cbc:ID>${l.n}</cbc:ID><${qtyTag} unitCode="C62">${l.qty.toString()}</${qtyTag}><cbc:LineExtensionAmount${cur}>${a2(l.net)}</cbc:LineExtensionAmount>`
    + `<cac:Item>${el("cbc:Name", l.description.slice(0, 200))}${taxCategory("cac:ClassifiedTaxCategory", l.taxPercent, i.zero, false)}</cac:Item>`
    + `<cac:Price><cbc:PriceAmount${cur}>${unitPrice(l.net, l.qty)}</cbc:PriceAmount></cac:Price></${lineTag}>`).join("");
  // У кредитового счёта платит не покупатель: реквизитов продавца нет, способ — «не задан»
  // (UNCL 4461 код 1) — XRechnung требует группу платёжных указаний и у него (BR-DE-1).
  const payment = i.isCredit
    ? `<cac:PaymentMeans><cbc:PaymentMeansCode>1</cbc:PaymentMeansCode></cac:PaymentMeans>`
    : filled(i.seller.iban)
    ? `<cac:PaymentMeans><cbc:PaymentMeansCode>58</cbc:PaymentMeansCode>${el("cbc:PaymentID", `${i.number}`)}<cac:PayeeFinancialAccount>${el("cbc:ID", i.seller.iban!.replace(/\s/g, "").toUpperCase())}${el("cbc:Name", i.seller.accountName)}</cac:PayeeFinancialAccount></cac:PaymentMeans>`
    : "";
  return `<?xml version="1.0" encoding="UTF-8"?>\n<${root} ${ns} xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">`
    + el("cbc:CustomizationID", CUSTOMIZATION[i.profile])
    + el("cbc:ProfileID", PEPPOL_PROFILE)
    + el("cbc:ID", String(i.number))
    + el("cbc:IssueDate", i.date)
    + (i.isCredit ? "" : el("cbc:DueDate", i.dueDate))
    + el(i.isCredit ? "cbc:CreditNoteTypeCode" : "cbc:InvoiceTypeCode", i.isCredit ? "381" : "380")
    + el("cbc:Note", i.note)
    + el("cbc:DocumentCurrencyCode", i.unit)
    + el("cbc:BuyerReference", i.buyerReference)
    + (i.creditOf ? `<cac:BillingReference><cac:InvoiceDocumentReference>${el("cbc:ID", String(i.creditOf.number))}${el("cbc:IssueDate", i.creditOf.date)}</cac:InvoiceDocumentReference></cac:BillingReference>` : "")
    + `<cac:AccountingSupplierParty>${party(i.seller, true)}</cac:AccountingSupplierParty>`
    + `<cac:AccountingCustomerParty>${party(i.buyer, false)}</cac:AccountingCustomerParty>`
    + (k ? `<cac:Delivery>${el("cbc:ActualDeliveryDate", i.date)}<cac:DeliveryLocation><cac:Address>${el("cbc:StreetName", i.buyer.street)}${el("cbc:CityName", i.buyer.city)}${el("cbc:PostalZone", i.buyer.postalCode)}<cac:Country>${el("cbc:IdentificationCode", i.buyer.country)}</cac:Country></cac:Address></cac:DeliveryLocation></cac:Delivery>` : "")
    + payment
    // BR-CO-25: у положительной суммы к оплате нужен срок или условия. У счёта срок стоит
    // в DueDate, у кредитового — условием со ссылкой на исходный счёт.
    + (i.isCredit ? `<cac:PaymentTerms>${el("cbc:Note", i.creditOf ? `Credit note to invoice ${i.creditOf.number}` : "Credit note")}</cac:PaymentTerms>` : "")
    + `<cac:TaxTotal><cbc:TaxAmount${cur}>${a2(i.tax)}</cbc:TaxAmount>${subtotals}</cac:TaxTotal>`
    + `<cac:LegalMonetaryTotal><cbc:LineExtensionAmount${cur}>${a2(i.net)}</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount${cur}>${a2(i.net)}</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount${cur}>${a2(i.gross)}</cbc:TaxInclusiveAmount><cbc:PayableAmount${cur}>${a2(i.gross)}</cbc:PayableAmount></cac:LegalMonetaryTotal>`
    + lines
    + `</${root}>\n`;
}
