import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { PDFDocument, PDFName, PDFHexString, PDFString, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { Dec } from "./money.js";
import { xmlText } from "./ledger-formats.js";
import { category, filled, looksLikeVatId, unitPrice, VATEX, type EInput, type EParty, type ESeller } from "./einvoice.js";

// ZUGFeRD 2.3 / Factur-X 1.07, профиль EN 16931 (слайс LH): счёт в PDF/A-3b, внутри —
// тот же счёт в синтаксисе UN/CEFACT CII (`factur-x.xml`). Человек читает страницу,
// программа бухгалтерии — вложение. Суммы — те же итоги `invoiceTotals`, что у UBL (LG):
// своей арифметики тут нет, файл и страница их только раскладывают.
//
// PDF/A-3b требует встроенных шрифтов (DejaVu Sans, лежит в assets/fonts), профиля
// цвета (sRGB из littleCMS, zlib, assets/icc), XMP с отметкой PDF/A и описанием схемы fx,
// вложения с /AFRelationship и ссылкой из каталога (/AF). Проверка — Mustang (veraPDF +
// правила EN 16931 и ZUGFeRD), `scripts/einvoice-validate.sh`.

const a2 = (v: Dec) => v.toFixed(2);
const d102 = (iso: string) => iso.replace(/-/g, "");

function el(name: string, v: string | null | undefined, attrs = ""): string {
  return v === null || v === undefined || v === "" ? "" : `<${name}${attrs}>${xmlText(v)}</${name}>`;
}

function ciiParty(tag: string, p: EParty & Partial<ESeller>, seller: boolean): string {
  const vat = looksLikeVatId(p.taxId, p.country);
  const reg = filled(p.taxId)
    ? vat
      ? `<ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">${xmlText(p.taxId!.replace(/\s/g, "").toUpperCase())}</ram:ID></ram:SpecifiedTaxRegistration>`
      : seller
        ? `<ram:SpecifiedTaxRegistration><ram:ID schemeID="FC">${xmlText(p.taxId!.trim())}</ram:ID></ram:SpecifiedTaxRegistration>`
        : ""
    : "";
  const contact = seller && (filled(p.contactName) || filled(p.contactPhone) || filled(p.contactEmail))
    ? `<ram:DefinedTradeContact>${el("ram:PersonName", p.contactName)}`
      + (filled(p.contactPhone) ? `<ram:TelephoneUniversalCommunication>${el("ram:CompleteNumber", p.contactPhone)}</ram:TelephoneUniversalCommunication>` : "")
      + (filled(p.contactEmail) ? `<ram:EmailURIUniversalCommunication>${el("ram:URIID", p.contactEmail)}</ram:EmailURIUniversalCommunication>` : "")
      + `</ram:DefinedTradeContact>`
    : "";
  return `<${tag}>`
    + el("ram:Name", filled(p.legalName) ? p.legalName : p.name)
    + (filled(p.regNo) ? `<ram:SpecifiedLegalOrganization>${el("ram:ID", p.regNo)}</ram:SpecifiedLegalOrganization>` : "")
    + contact
    + `<ram:PostalTradeAddress>${el("ram:PostcodeCode", p.postalCode)}${el("ram:LineOne", p.street)}${el("ram:CityName", p.city)}${el("ram:CountryID", p.country)}</ram:PostalTradeAddress>`
    + (filled(p.endpointId) ? `<ram:URIUniversalCommunication>${el("ram:URIID", p.endpointId!.trim(), ` schemeID="${xmlText(p.endpointScheme ?? "EM")}"`)}</ram:URIUniversalCommunication>` : "")
    + reg
    + `</${tag}>`;
}

function ciiTax(percent: Dec, i: EInput, amounts?: { net: Dec; tax: Dec }): string {
  const c = category(percent, i.zero);
  const exempt = amounts && c !== "S" && c !== "Z";
  return `<ram:ApplicableTradeTax>`
    + (amounts ? el("ram:CalculatedAmount", a2(amounts.tax)) : "")
    + `<ram:TypeCode>VAT</ram:TypeCode>`
    + (exempt ? el("ram:ExemptionReason", i.zero?.reason) : "")
    + (amounts ? el("ram:BasisAmount", a2(amounts.net)) : "")
    + `<ram:CategoryCode>${c}</ram:CategoryCode>`
    + (exempt ? el("ram:ExemptionReasonCode", VATEX[c as keyof typeof VATEX]) : "")
    + `<ram:RateApplicablePercent>${percent.toFixed(2)}</ram:RateApplicablePercent>`
    + `</ram:ApplicableTradeTax>`;
}

/** Счёт в синтаксисе CII D16B, профиль EN 16931. Проверки — заранее, `einvoiceBlock`. */
export function buildCii(i: EInput): string {
  const cur = ` currencyID="${xmlText(i.unit)}"`;
  const k = i.zero?.category === "K" && i.lines.some((l) => l.taxPercent.isZero());
  const lines = i.lines.map((l) => `<ram:IncludedSupplyChainTradeLineItem>`
    + `<ram:AssociatedDocumentLineDocument><ram:LineID>${l.n}</ram:LineID></ram:AssociatedDocumentLineDocument>`
    + `<ram:SpecifiedTradeProduct>${el("ram:Name", l.description.slice(0, 200))}</ram:SpecifiedTradeProduct>`
    + `<ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>${unitPrice(l.net, l.qty)}</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement>`
    + `<ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="C62">${l.qty.toString()}</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>`
    + `<ram:SpecifiedLineTradeSettlement>${ciiTax(l.taxPercent, i)}<ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>${a2(l.net)}</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement>`
    + `</ram:IncludedSupplyChainTradeLineItem>`).join("");
  // Даты поставки у счёта нет: пишем дату счёта (§ 14 UStG её требует, а «Leistungsdatum
  // = Rechnungsdatum» — обычная запись), и страница говорит это словами.
  const delivery = (k
    ? `<ram:ShipToTradeParty><ram:PostalTradeAddress>${el("ram:PostcodeCode", i.buyer.postalCode)}${el("ram:LineOne", i.buyer.street)}${el("ram:CityName", i.buyer.city)}${el("ram:CountryID", i.buyer.country)}</ram:PostalTradeAddress></ram:ShipToTradeParty>`
    : "")
    + `<ram:ActualDeliverySupplyChainEvent><ram:OccurrenceDateTime><udt:DateTimeString format="102">${d102(i.date)}</udt:DateTimeString></ram:OccurrenceDateTime></ram:ActualDeliverySupplyChainEvent>`;
  const payment = i.isCredit
    ? `<ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>1</ram:TypeCode></ram:SpecifiedTradeSettlementPaymentMeans>`
    : filled(i.seller.iban)
      ? `<ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>58</ram:TypeCode><ram:PayeePartyCreditorFinancialAccount>${el("ram:IBANID", i.seller.iban!.replace(/\s/g, "").toUpperCase())}${el("ram:AccountName", i.seller.accountName)}</ram:PayeePartyCreditorFinancialAccount></ram:SpecifiedTradeSettlementPaymentMeans>`
      : "";
  const terms = i.isCredit
    ? `<ram:SpecifiedTradePaymentTerms>${el("ram:Description", i.creditOf ? `Credit note to invoice ${i.creditOf.number}` : "Credit note")}</ram:SpecifiedTradePaymentTerms>`
    : `<ram:SpecifiedTradePaymentTerms><ram:DueDateDateTime><udt:DateTimeString format="102">${d102(i.dueDate)}</udt:DateTimeString></ram:DueDateDateTime></ram:SpecifiedTradePaymentTerms>`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">`
    + `<rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>urn:cen.eu:en16931:2017</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>`
    + `<rsm:ExchangedDocument>${el("ram:ID", String(i.number))}<ram:TypeCode>${i.isCredit ? "381" : "380"}</ram:TypeCode>`
    + `<ram:IssueDateTime><udt:DateTimeString format="102">${d102(i.date)}</udt:DateTimeString></ram:IssueDateTime>`
    + (filled(i.note) ? `<ram:IncludedNote>${el("ram:Content", i.note)}</ram:IncludedNote>` : "")
    + `</rsm:ExchangedDocument>`
    + `<rsm:SupplyChainTradeTransaction>${lines}`
    + `<ram:ApplicableHeaderTradeAgreement>${el("ram:BuyerReference", i.buyerReference)}${ciiParty("ram:SellerTradeParty", i.seller, true)}${ciiParty("ram:BuyerTradeParty", i.buyer, false)}</ram:ApplicableHeaderTradeAgreement>`
    + `<ram:ApplicableHeaderTradeDelivery>${delivery}</ram:ApplicableHeaderTradeDelivery>`
    + `<ram:ApplicableHeaderTradeSettlement>`
    + (i.isCredit ? "" : el("ram:PaymentReference", String(i.number)))
    + el("ram:InvoiceCurrencyCode", i.unit)
    + payment
    + i.byRate.map((g) => ciiTax(g.percent, i, { net: g.net, tax: g.tax })).join("")
    + terms
    + `<ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:LineTotalAmount>${a2(i.net)}</ram:LineTotalAmount><ram:TaxBasisTotalAmount>${a2(i.net)}</ram:TaxBasisTotalAmount><ram:TaxTotalAmount${cur}>${a2(i.tax)}</ram:TaxTotalAmount><ram:GrandTotalAmount>${a2(i.gross)}</ram:GrandTotalAmount><ram:DuePayableAmount>${a2(i.gross)}</ram:DuePayableAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation>`
    + (i.creditOf ? `<ram:InvoiceReferencedDocument>${el("ram:IssuerAssignedID", String(i.creditOf.number))}<ram:FormattedIssueDateTime><qdt:DateTimeString format="102">${d102(i.creditOf.date)}</qdt:DateTimeString></ram:FormattedIssueDateTime></ram:InvoiceReferencedDocument>` : "")
    + `</ram:ApplicableHeaderTradeSettlement></rsm:SupplyChainTradeTransaction></rsm:CrossIndustryInvoice>\n`;
}

// ── Страница ──────────────────────────────────────────────────────────────

const asset = (rel: string) => readFileSync(new URL(`../../assets/${rel}`, import.meta.url));
let cache: { regular: Buffer; bold: Buffer; icc: Buffer } | null = null;
const assets = () => (cache ??= { regular: asset("fonts/DejaVuSans.ttf"), bold: asset("fonts/DejaVuSans-Bold.ttf"), icc: asset("icc/sRGB.icc") });

const money = (v: Dec, unit: string) => `${new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v.toFixed(2)))} ${unit}`;
const price = (v: string) => new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(Number(v));
const num = (v: string) => new Intl.NumberFormat("de-DE", { maximumFractionDigits: 6 }).format(Number(v));
const dateDe = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

/** Слова страницы: немецкий и английский рядом — бланк для Германии и соседей. */
const W = {
  invoice: "Rechnung / Invoice", credit: "Rechnungskorrektur / Credit note", no: "Nr. / No.", date: "Datum / Date",
  due: "Fällig am / Due date", delivery: "Leistungsdatum / Delivery", buyerRef: "Ihre Referenz / Your reference", toInvoice: "zu Rechnung / to invoice",
  pos: "Pos.", desc: "Beschreibung / Description", qty: "Menge", price: "Einzelpreis", vat: "USt", net: "Netto",
  sumNet: "Summe netto / Net total", sumVat: "Umsatzsteuer / VAT", total: "Gesamtbetrag / Total",
  pay: "Bitte überweisen Sie den Betrag auf / Please transfer to", ref: "Verwendungszweck / Reference",
  vatId: "USt-IdNr.", taxNo: "Steuernummer", regNo: "Register", page: "Seite / Page",
  embedded: "Dieses PDF enthält die Rechnung als ZUGFeRD-Datei (EN 16931). / This PDF carries the invoice as a ZUGFeRD file (EN 16931).",
};

type Ctx = { doc: PDFDocument; page: PDFPage; y: number; font: PDFFont; bold: PDFFont; pages: PDFPage[] };
const A4: [number, number] = [595.28, 841.89];
const M = 50;
const ink = rgb(0.1, 0.1, 0.12), grey = rgb(0.42, 0.42, 0.46), line = rgb(0.8, 0.8, 0.82);

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    let cur = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = cur ? `${cur} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width) { cur = next; continue; }
      if (cur) out.push(cur);
      // Слово длиннее строки режется по знакам.
      let w = word;
      while (font.widthOfTextAtSize(w, size) > width && w.length > 1) {
        let n = w.length;
        while (n > 1 && font.widthOfTextAtSize(w.slice(0, n), size) > width) n--;
        out.push(w.slice(0, n)); w = w.slice(n);
      }
      cur = w;
    }
    out.push(cur);
  }
  return out;
}

/** Символы, которых нет в шрифте, pdf-lib не пропустит — заменяем знаком вопроса. */
function safe(font: PDFFont, s: string): string {
  const set = new Set(font.getCharacterSet());
  return Array.from(s).map((ch) => (set.has(ch.codePointAt(0)!) ? ch : "?")).join("");
}

function text(c: Ctx, s: string, x: number, y: number, size = 9, f?: PDFFont, color = ink) {
  const font = f ?? c.font;
  c.page.drawText(safe(font, s), { x, y, size, font, color });
}
const right = (c: Ctx, s: string, xr: number, y: number, size = 9, f?: PDFFont) => {
  const font = f ?? c.font;
  text(c, s, xr - font.widthOfTextAtSize(safe(font, s), size), y, size, font);
};

function newPage(c: Ctx) {
  c.page = c.doc.addPage(A4);
  c.pages.push(c.page);
  c.y = A4[1] - M;
}
const need = (c: Ctx, h: number, onBreak?: () => void) => {
  if (c.y - h < M + 30) { newPage(c); onBreak?.(); }
};

function partyLines(p: EParty): string[] {
  return [filled(p.legalName) ? p.legalName! : p.name, p.street ?? "", [p.postalCode, p.city].filter(filled).join(" "), p.country ?? ""].filter(filled);
}

async function drawInvoice(doc: PDFDocument, i: EInput): Promise<void> {
  const a = assets();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(a.regular, { subset: true });
  const bold = await doc.embedFont(a.bold, { subset: true });
  const c: Ctx = { doc, page: doc.addPage(A4), y: A4[1] - M, font, bold, pages: [] };
  c.pages.push(c.page);
  const s = i.seller, width = A4[0] - 2 * M;

  // Шапка: продавец слева крупно, строка отправителя, покупатель.
  text(c, safe(bold, filled(s.legalName) ? s.legalName! : s.name), M, c.y, 14, bold); c.y -= 18;
  for (const l of partyLines(s).slice(1)) { text(c, l, M, c.y, 9, font, grey); c.y -= 12; }
  const ids = [
    filled(s.taxId) ? `${looksLikeVatId(s.taxId, s.country) ? W.vatId : W.taxNo}: ${s.taxId}` : "",
    filled(s.regNo) ? `${W.regNo}: ${s.regNo}` : "",
  ].filter(Boolean).join(" · ");
  if (ids) { text(c, ids, M, c.y, 8, font, grey); c.y -= 12; }
  const contact = [s.contactName, s.contactPhone, s.contactEmail].filter(filled).join(" · ");
  if (contact) { text(c, contact, M, c.y, 8, font, grey); c.y -= 12; }
  c.y -= 18;
  const top = c.y;
  for (const l of partyLines(i.buyer)) { text(c, l, M, c.y, 10); c.y -= 13; }
  if (filled(i.buyer.taxId)) { text(c, `${looksLikeVatId(i.buyer.taxId, i.buyer.country) ? W.vatId : W.taxNo}: ${i.buyer.taxId}`, M, c.y, 8, font, grey); c.y -= 12; }

  // Справа: номер, даты, ссылка покупателя.
  const meta: [string, string][] = [
    [W.no, String(i.number)], [W.date, dateDe(i.date)], [W.delivery, dateDe(i.date)],
    ...(i.isCredit ? (i.creditOf ? [[W.toInvoice, `${i.creditOf.number} (${dateDe(i.creditOf.date)})`] as [string, string]] : []) : [[W.due, dateDe(i.dueDate)] as [string, string]]),
    ...(filled(i.buyerReference) ? [[W.buyerRef, i.buyerReference!] as [string, string]] : []),
  ];
  let my = top;
  for (const [k, v] of meta) { text(c, k, 310, my, 8, font, grey); right(c, v, A4[0] - M, my, 9); my -= 13; }
  c.y = Math.min(c.y, my) - 24;

  text(c, i.isCredit ? W.credit : W.invoice, M, c.y, 16, bold); c.y -= 26;
  if (filled(i.note)) { for (const l of wrap(i.note!, font, 9, width)) { need(c, 12); text(c, l, M, c.y, 9); c.y -= 12; } c.y -= 6; }

  // Таблица строк.
  // Правые края колонок: количество, цена, ставка, сумма строки.
  const col = { pos: M, desc: M + 30, qty: 315, price: 385, vat: 430, net: A4[0] - M };
  const header = () => {
    text(c, W.pos, col.pos, c.y, 8, bold); text(c, W.desc, col.desc, c.y, 8, bold);
    right(c, W.qty, col.qty, c.y, 8, bold); right(c, W.price, col.price, c.y, 8, bold);
    right(c, W.vat, col.vat, c.y, 8, bold); right(c, W.net, col.net, c.y, 8, bold);
    c.y -= 5; c.page.drawLine({ start: { x: M, y: c.y }, end: { x: A4[0] - M, y: c.y }, thickness: 0.6, color: line }); c.y -= 12;
  };
  header();
  for (const l of i.lines) {
    const desc = wrap(l.description, font, 9, col.qty - 45 - col.desc);
    need(c, 12 * desc.length + 4, header);
    text(c, String(l.n), col.pos, c.y);
    right(c, num(l.qty.toString()), col.qty, c.y);
    right(c, price(unitPrice(l.net, l.qty)), col.price, c.y);
    right(c, `${num(l.taxPercent.toString())} %`, col.vat, c.y);
    right(c, money(l.net, i.unit), col.net, c.y);
    for (const d of desc) { text(c, d, col.desc, c.y); c.y -= 12; }
    c.y -= 4;
  }

  // Итоги по ставкам.
  need(c, 24 + 14 * (i.byRate.length + 2));
  c.page.drawLine({ start: { x: 300, y: c.y + 6 }, end: { x: A4[0] - M, y: c.y + 6 }, thickness: 0.6, color: line });
  c.y -= 8;
  text(c, W.sumNet, 300, c.y); right(c, money(i.net, i.unit), A4[0] - M, c.y); c.y -= 14;
  for (const g of i.byRate) { text(c, `${W.sumVat} ${num(g.percent.toString())} %`, 300, c.y); right(c, money(g.tax, i.unit), A4[0] - M, c.y); c.y -= 14; }
  text(c, W.total, 300, c.y, 10, bold); right(c, money(i.gross, i.unit), A4[0] - M, c.y, 10, bold); c.y -= 26;

  // Освобождение от налога и платёж.
  if (i.lines.some((l) => l.taxPercent.isZero()) && filled(i.zero?.reason)) {
    for (const l of wrap(i.zero!.reason!, font, 9, width)) { need(c, 12); text(c, l, M, c.y, 9); c.y -= 12; }
    c.y -= 6;
  }
  if (!i.isCredit && filled(s.iban)) {
    need(c, 40);
    text(c, W.pay, M, c.y, 9, bold); c.y -= 13;
    text(c, `IBAN ${s.iban!.replace(/\s/g, "").toUpperCase().replace(/(.{4})/g, "$1 ").trim()}${filled(s.accountName) ? ` · ${s.accountName}` : ""}`, M, c.y); c.y -= 13;
    text(c, `${W.ref}: ${i.number}`, M, c.y); c.y -= 13;
  }

  // Подвал каждой страницы.
  c.pages.forEach((p, n) => {
    c.page = p;
    for (const [k, l] of wrap(W.embedded, font, 7, width).entries()) text(c, l, M, 30 - k * 9, 7, font, grey);
    right(c, `${W.page} ${n + 1}/${c.pages.length}`, A4[0] - M, 48, 7);
  });
}

// ── PDF/A-3b с вложением ──────────────────────────────────────────────────

function xmp(i: EInput, title: string, author: string, iso: string, producer: string): string {
  const x = (v: string) => xmlText(v);
  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"><pdfaid:part>3</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance></rdf:Description>
<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:format>application/pdf</dc:format><dc:title><rdf:Alt><rdf:li xml:lang="x-default">${x(title)}</rdf:li></rdf:Alt></dc:title><dc:creator><rdf:Seq><rdf:li>${x(author)}</rdf:li></rdf:Seq></dc:creator></rdf:Description>
<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/"><xmp:CreateDate>${iso}</xmp:CreateDate><xmp:ModifyDate>${iso}</xmp:ModifyDate><xmp:MetadataDate>${iso}</xmp:MetadataDate><xmp:CreatorTool>${x(producer)}</xmp:CreatorTool></rdf:Description>
<rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/"><pdf:Producer>${x(producer)}</pdf:Producer></rdf:Description>
<rdf:Description rdf:about="" xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#"><fx:DocumentType>INVOICE</fx:DocumentType><fx:DocumentFileName>factur-x.xml</fx:DocumentFileName><fx:Version>1.0</fx:Version><fx:ConformanceLevel>EN 16931</fx:ConformanceLevel></rdf:Description>
<rdf:Description rdf:about="" xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/" xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#">
<pdfaExtension:schemas><rdf:Bag><rdf:li rdf:parseType="Resource">
<pdfaSchema:schema>Factur-X PDFA Extension Schema</pdfaSchema:schema>
<pdfaSchema:namespaceURI>urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#</pdfaSchema:namespaceURI>
<pdfaSchema:prefix>fx</pdfaSchema:prefix>
<pdfaSchema:property><rdf:Seq>
<rdf:li rdf:parseType="Resource"><pdfaProperty:name>DocumentFileName</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>name of the embedded XML invoice file</pdfaProperty:description></rdf:li>
<rdf:li rdf:parseType="Resource"><pdfaProperty:name>DocumentType</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>INVOICE</pdfaProperty:description></rdf:li>
<rdf:li rdf:parseType="Resource"><pdfaProperty:name>Version</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>The actual version of the Factur-X XML schema</pdfaProperty:description></rdf:li>
<rdf:li rdf:parseType="Resource"><pdfaProperty:name>ConformanceLevel</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>The conformance level of the embedded Factur-X data</pdfaProperty:description></rdf:li>
</rdf:Seq></pdfaSchema:property>
</rdf:li></rdf:Bag></pdfaExtension:schemas></rdf:Description>
</rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
}

/** Штамп для PDF и XMP: секунды, зона UTC — одно и то же время в обоих местах (PDF/A 6.6.3). */
function stamp(now: Date) {
  const iso = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  return { iso, date: new Date(iso) };
}

/**
 * PDF/A-3b: страница счёта и вложение `factur-x.xml` (/AFRelationship /Alternative —
 * так ZUGFeRD велит для профиля EN 16931). `now` — для тестов: одинаковый вход даёт
 * одинаковый файл, кроме идентификатора.
 */
export async function buildZugferdPdf(i: EInput, xml: string, now = new Date()): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  await drawInvoice(doc, i);
  const { iso, date } = stamp(now);
  const author = filled(i.seller.legalName) ? i.seller.legalName! : i.seller.name;
  const title = `${i.isCredit ? "Rechnungskorrektur" : "Rechnung"} ${i.number}`;
  const producer = "Trientes Books";
  doc.setTitle(title); doc.setAuthor(author); doc.setProducer(producer); doc.setCreator(producer);
  doc.setCreationDate(date); doc.setModificationDate(date);

  const ctx = doc.context;
  const xmlBytes = new TextEncoder().encode(xml);
  const pdfDate = PDFString.fromDate(date);
  const ef = ctx.flateStream(xmlBytes, {
    Type: "EmbeddedFile", Subtype: "text/xml",
    Params: { ModDate: pdfDate, Size: xmlBytes.length },
  });
  const efRef = ctx.register(ef);
  const spec = ctx.obj({
    Type: "Filespec", F: PDFString.of("factur-x.xml"), UF: PDFHexString.fromText("factur-x.xml"),
    Desc: PDFString.of("Factur-X/ZUGFeRD invoice"), AFRelationship: "Alternative",
    EF: { F: efRef, UF: efRef },
  });
  const specRef = ctx.register(spec);
  const cat = doc.catalog;
  cat.set(PDFName.of("AF"), ctx.obj([specRef]));
  cat.set(PDFName.of("Names"), ctx.obj({ EmbeddedFiles: { Names: [PDFString.of("factur-x.xml"), specRef] } }));

  const meta = ctx.stream(new TextEncoder().encode(xmp(i, title, author, iso, producer)), { Type: "Metadata", Subtype: "XML" });
  cat.set(PDFName.of("Metadata"), ctx.register(meta));
  const icc = ctx.flateStream(assets().icc, { N: 3 });
  cat.set(PDFName.of("OutputIntents"), ctx.obj([{
    Type: "OutputIntent", S: "GTS_PDFA1", OutputConditionIdentifier: PDFString.of("sRGB"),
    Info: PDFString.of("sRGB IEC61966-2.1"), DestOutputProfile: ctx.register(icc),
  }]));
  cat.set(PDFName.of("PageMode"), PDFName.of("UseAttachments"));

  const id = PDFHexString.of(randomBytes(16).toString("hex"));
  ctx.trailerInfo.ID = ctx.obj([id, id]);
  return doc.save({ useObjectStreams: false });
}
