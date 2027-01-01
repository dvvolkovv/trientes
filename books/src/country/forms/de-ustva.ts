import type { FormBox, FormTerm, ReturnForm } from "../return-form.js";

// Германия: Umsatzsteuer-Voranmeldung (USt 1 A) 2027 (слайс LE). Строки бланка и номера
// граф (Kennzahl) сверены 01.01.2027 с образцом BMF к письму от 18.12.2026
// (III C 3 – S 7344/00039/008/033), который действует с периода январь 2027:
// https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/2026-12-22-vordruckmuster-USt-voranmeldung-2027.pdf
// (копия — trientes-artifacts/classification/ustva/bmf-ustva-2027.pdf).
//
// У строк 13, 14, 25, 26 бланк спрашивает только базу (налог считает сам) — графа у нас
// несёт и налог книги, чтобы сверка итога была видна. У строк 16, 18, 28–32 номеров два:
// база и налог (`kzTax`).
//
// Обратное начисление пакета (RC19) — это услуги исполнителя из другой страны ЕС (§ 13b
// Abs. 1, графы 46/47): самый частый случай. Строительные работы и прочее по § 13b Abs. 2
// (графы 84/85) своего кода не имеют — их разносит консультант или свой код организации.

const c = (code: string, dir: "output" | "input", part: "base" | "tax"): FormTerm => ({ code, dir, part });
const b = (box: string, col: "base" | "tax", sign?: -1): FormTerm => ({ box, col, ...(sign ? { sign } : {}) });
const n = (de: string, en: string, ru: string) => ({ de, en, ru });
type N = ReturnType<typeof n>;

/** Графа с базой (и налогом), у налога может быть свой номер. */
const pair = (kz: string, line: string, name: N, code: string | null, opts: { kzTax?: string; tax?: boolean } = {}): FormBox => ({
  id: kz, kz, line, name, ...(opts.kzTax ? { kzTax: opts.kzTax } : {}),
  ...(code ? { base: [c(code, "output", "base")], ...(opts.tax !== false ? { tax: [c(code, "output", "tax")] } : {}) } : {}),
});
const base = (kz: string, line: string, name: N, code?: string): FormBox => ({ id: kz, kz, line, name, ...(code ? { base: [c(code, "output", "base")] } : {}) });
const tax = (kz: string, line: string, name: N, terms?: FormTerm[]): FormBox => ({ id: kz, kz, line, name, ...(terms ? { tax: terms } : {}) });

/** Строки 13–18 и 25–32: налог, который складывается в строку 37. */
const OUTPUT_TAX = ["81", "86", "35", "76", "89", "93", "95", "94", "46", "73", "84"];
/** Строки 38–44: вычитаемое в строке 45. */
const INPUT_TAX = ["66", "61", "62", "67", "63", "59", "64"];

export const DE_USTVA: ReturnForm = {
  key: "USTVA",
  name: n("Umsatzsteuer-Voranmeldung (USt 1 A)", "VAT advance return (USt 1 A)", "Предварительная декларация НДС (USt 1 A)"),
  version: "USt 1 A 2027, BMF 18.12.2026",
  source: "https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/2026-12-22-vordruckmuster-USt-voranmeldung-2027.pdf",
  // Бланк спрашивает входной налог, а не базу закупок.
  ignore: [{ dir: "input", part: "base" }],
  sections: [
    {
      name: n("A. Steuerpflichtige Lieferungen, sonstige Leistungen und unentgeltliche Wertabgaben", "A. Taxable supplies, services and gratuitous supplies", "A. Облагаемые поставки, услуги и безвозмездная передача"),
      boxes: [
        pair("81", "13", n("zum Steuersatz von 19 %", "at the rate of 19 %", "по ставке 19 %"), "S19"),
        pair("86", "14", n("zum Steuersatz von 7 %", "at the rate of 7 %", "по ставке 7 %"), "R7"),
        base("87", "15", n("zum Steuersatz von 0 %", "at the rate of 0 %", "по ставке 0 %"), "Z0"),
        pair("35", "16", n("zu anderen Steuersätzen", "at other rates", "по другим ставкам"), null, { kzTax: "36" }),
        base("77", "17", n("Lieferungen land- und forstwirtschaftlicher Betriebe nach § 24 UStG an Abnehmer mit USt-IdNr.", "Supplies of farms under § 24 UStG to buyers with a VAT ID", "Поставки хозяйств по § 24 UStG покупателям с номером плательщика")),
        pair("76", "18", n("Umsätze, für die eine Steuer nach § 24 UStG zu entrichten ist (Sägewerkserzeugnisse, Getränke, alkoholische Flüssigkeiten)", "Supplies taxed under § 24 UStG (sawmill products, beverages, alcoholic liquids)", "Обороты с налогом по § 24 UStG (пиломатериалы, напитки, алкоголь)"), null, { kzTax: "80" }),
      ],
    },
    {
      name: n("B. Steuerfreie Lieferungen, sonstige Leistungen und unentgeltliche Wertabgaben", "B. Tax-free supplies, services and gratuitous supplies", "B. Освобождённые поставки, услуги и безвозмездная передача"),
      boxes: [
        base("41", "19", n("Innergemeinschaftliche Lieferungen (§ 4 Nr. 1 Buchst. b UStG) an Abnehmer mit USt-IdNr.", "Intra-EU supplies (§ 4(1)(b)) to buyers with a VAT ID", "Поставки в другие страны ЕС (§ 4 п. 1 лит. b) покупателям с номером плательщика"), "IG"),
        base("44", "20", n("Innergemeinschaftliche Lieferungen neuer Fahrzeuge an Abnehmer ohne USt-IdNr.", "Intra-EU supplies of new vehicles to buyers without a VAT ID", "Новые транспортные средства в ЕС покупателям без номера плательщика")),
        base("49", "21", n("Innergemeinschaftliche Lieferungen neuer Fahrzeuge außerhalb eines Unternehmens (§ 2a UStG)", "Intra-EU supplies of new vehicles outside a business (§ 2a)", "Новые транспортные средства в ЕС вне предпринимательства (§ 2a)")),
        base("43", "22", n("Weitere steuerfreie Umsätze mit Vorsteuerabzug (z. B. Ausfuhrlieferungen, § 4 Nr. 2 bis 7 UStG)", "Other tax-free supplies with input tax deduction (e.g. exports, § 4(2)–(7))", "Прочие освобождённые обороты с вычетом (например вывоз, § 4 п. 2–7)"), "EXP"),
        base("48", "23", n("Steuerfreie Umsätze ohne Vorsteuerabzug (z. B. § 4 Nr. 8 bis 29 oder § 19 Abs. 1 UStG)", "Tax-free supplies without input tax deduction (e.g. § 4(8)–(29) or § 19(1))", "Освобождённые обороты без вычета (например § 4 п. 8–29 или § 19 абз. 1)"), "EX"),
      ],
    },
    {
      name: n("C. Innergemeinschaftliche Erwerbe", "C. Intra-EU acquisitions", "C. Приобретения в других странах ЕС"),
      boxes: [
        base("91", "24", n("Steuerfreie innergemeinschaftliche Erwerbe von bestimmten Gegenständen und Anlagegold (§§ 4b und 25c UStG)", "Tax-free intra-EU acquisitions of certain goods and investment gold (§§ 4b, 25c)", "Освобождённые приобретения отдельных товаров и инвестиционного золота (§§ 4b, 25c)")),
        pair("89", "25", n("Steuerpflichtige innergemeinschaftliche Erwerbe zum Steuersatz von 19 %", "Taxable intra-EU acquisitions at 19 %", "Облагаемые приобретения в ЕС по ставке 19 %"), "IE19"),
        pair("93", "26", n("zum Steuersatz von 7 %", "at 7 %", "по ставке 7 %"), null),
        base("90", "27", n("zum Steuersatz von 0 %", "at 0 %", "по ставке 0 %")),
        pair("95", "28", n("zu anderen Steuersätzen", "at other rates", "по другим ставкам"), null, { kzTax: "98" }),
        pair("94", "29", n("neuer Fahrzeuge (§ 1b Abs. 2 und 3 UStG) von Lieferern ohne USt-IdNr. zum allgemeinen Steuersatz", "New vehicles (§ 1b(2),(3)) from suppliers without a VAT ID at the general rate", "Новые транспортные средства (§ 1b абз. 2, 3) от поставщиков без номера по общей ставке"), null, { kzTax: "96" }),
      ],
    },
    {
      name: n("D. Leistungsempfänger als Steuerschuldner (§ 13b UStG)", "D. Recipient liable for the tax (§ 13b UStG)", "D. Налог платит получатель (§ 13b UStG)"),
      boxes: [
        pair("46", "30", n("Sonstige Leistungen nach § 3a Abs. 2 UStG eines im übrigen Gemeinschaftsgebiet ansässigen Unternehmers (§ 13b Abs. 1 UStG)", "Services (§ 3a(2)) of a business established elsewhere in the EU (§ 13b(1))", "Услуги (§ 3a абз. 2) исполнителя из другой страны ЕС (§ 13b абз. 1)"), "RC19", { kzTax: "47" }),
        pair("73", "31", n("Umsätze, die unter das GrEStG fallen (§ 13b Abs. 2 Nr. 3 UStG)", "Supplies under the real estate transfer tax act (§ 13b(2)(3))", "Обороты под налог на передачу недвижимости (§ 13b абз. 2 п. 3)"), null, { kzTax: "74" }),
        pair("84", "32", n("Andere Leistungen (§ 13b Abs. 2 Nr. 1, 2, 4 bis 12 UStG)", "Other supplies (§ 13b(2)(1), (2), (4)–(12))", "Прочие обороты (§ 13b абз. 2 п. 1, 2, 4–12)"), null, { kzTax: "85" }),
      ],
    },
    {
      name: n("E. Ergänzende Angaben zu Umsätzen", "E. Supplementary information on supplies", "E. Дополнительно об оборотах"),
      boxes: [
        base("42", "33", n("Lieferungen des ersten Abnehmers bei innergemeinschaftlichen Dreiecksgeschäften (§ 25b UStG)", "Supplies of the first buyer in intra-EU triangular trade (§ 25b)", "Поставки первого покупателя в треугольной сделке в ЕС (§ 25b)")),
        base("60", "34", n("Steuerpflichtige Umsätze des leistenden Unternehmers, für die der Leistungsempfänger die Steuer nach § 13b Abs. 5 UStG schuldet", "Taxable supplies where the recipient owes the tax (§ 13b(5))", "Облагаемые обороты, налог по которым платит получатель (§ 13b абз. 5)")),
        base("21", "35", n("Nicht steuerbare sonstige Leistungen gemäß § 18b Satz 1 Nr. 2 UStG", "Non-taxable services under § 18b first sentence (2)", "Необлагаемые услуги по § 18b предл. 1 п. 2")),
        base("45", "36", n("Übrige nicht steuerbare Umsätze (Leistungsort nicht im Inland)", "Other non-taxable supplies (place of supply abroad)", "Прочие необлагаемые обороты (место оказания не в Германии)")),
        {
          id: "L37", line: "37", name: n("Umsatzsteuer (Summe der Zeilen 13 bis 18 und 25 bis 32)", "VAT (total of lines 13–18 and 25–32)", "НДС (сумма строк 13–18 и 25–32)"),
          tax: OUTPUT_TAX.map((x) => b(x, "tax")),
        },
      ],
    },
    {
      name: n("F. Abziehbare Vorsteuerbeträge und Berichtigung des Vorsteuerabzugs", "F. Deductible input tax and adjustments", "F. Входной налог к вычету и корректировки"),
      boxes: [
        tax("66", "38", n("Vorsteuerbeträge aus Rechnungen von anderen Unternehmern (§ 15 Abs. 1 Satz 1 Nr. 1 UStG)", "Input tax from invoices of other businesses (§ 15(1)(1))", "Входной налог по счетам других предпринимателей (§ 15 абз. 1 п. 1)"),
          ["S19", "R7"].map((x) => c(x, "input", "tax"))),
        tax("61", "39", n("Vorsteuerbeträge aus dem innergemeinschaftlichen Erwerb von Gegenständen (§ 15 Abs. 1 Satz 1 Nr. 3 UStG)", "Input tax on intra-EU acquisitions (§ 15(1)(3))", "Вычет по приобретениям в ЕС (§ 15 абз. 1 п. 3)"), [c("IE19", "input", "tax")]),
        tax("62", "40", n("Entstandene Einfuhrumsatzsteuer (§ 15 Abs. 1 Satz 1 Nr. 2 UStG)", "Import VAT incurred (§ 15(1)(2))", "Импортный НДС (§ 15 абз. 1 п. 2)")),
        tax("67", "41", n("Vorsteuerbeträge aus Leistungen im Sinne des § 13b UStG (§ 15 Abs. 1 Satz 1 Nr. 4 UStG)", "Input tax on § 13b supplies (§ 15(1)(4))", "Вычет по оборотам § 13b (§ 15 абз. 1 п. 4)"), [c("RC19", "input", "tax")]),
        tax("63", "42", n("Vorsteuerbeträge, die nach allgemeinen Durchschnittssätzen berechnet sind (§ 23a UStG)", "Input tax at flat rates (§ 23a)", "Вычет по средним нормам (§ 23a)")),
        tax("59", "43", n("Vorsteuerabzug für innergemeinschaftliche Lieferungen neuer Fahrzeuge außerhalb eines Unternehmens (§ 2a UStG) sowie von Kleinunternehmern (§ 15 Abs. 4a UStG)", "Input tax for intra-EU supplies of new vehicles outside a business and by small businesses (§ 15(4a))", "Вычет по новым транспортным средствам вне предпринимательства и у малых предприятий (§ 15 абз. 4a)")),
        tax("64", "44", n("Berichtigung des Vorsteuerabzugs (§ 15a UStG)", "Adjustment of input tax deduction (§ 15a)", "Корректировка вычета (§ 15a)")),
        {
          id: "L45", line: "45", name: n("Verbleibender Betrag (Zeile 37 abzüglich der Zeilen 38 bis 44)", "Remaining amount (line 37 less lines 38–44)", "Остаток (строка 37 минус строки 38–44)"),
          tax: [b("L37", "tax"), ...INPUT_TAX.map((x) => b(x, "tax", -1))],
        },
      ],
    },
    {
      name: n("G. Andere Steuerbeträge", "G. Other tax amounts", "G. Прочие суммы налога"),
      boxes: [
        tax("65", "46", n("Steuer infolge des Wechsels der Besteuerungsform sowie Nachsteuer auf versteuerte Anzahlungen wegen Steuersatzänderung", "Tax due to a change of taxation method and on advance payments after a rate change", "Налог при смене режима и доплата по авансам из-за смены ставки")),
        tax("69", "47", n("In Rechnungen unrichtig oder unberechtigt ausgewiesene Steuerbeträge (§ 14c UStG) u. a.", "Tax shown incorrectly or without entitlement on invoices (§ 14c) and similar", "Налог, неверно или без права указанный в счетах (§ 14c), и подобное")),
      ],
    },
    {
      name: n("H. Vorauszahlung/Überschuss", "H. Advance payment / credit", "H. Аванс к уплате / к возмещению"),
      boxes: [
        {
          id: "L48", line: "48", name: n("Umsatzsteuer-Vorauszahlung/Überschuss (Summe der Zeilen 45 bis 47)", "VAT advance payment / credit (total of lines 45–47)", "Аванс / переплата НДС (сумма строк 45–47)"),
          tax: [b("L45", "tax"), b("65", "tax"), b("69", "tax")],
        },
        tax("39", "49", n("Abzug der festgesetzten Sondervorauszahlung für Dauerfristverlängerung", "Deduction of the special advance payment for the filing extension", "Вычет специального аванса за продление срока")),
        {
          id: "83", kz: "83", line: "50", result: true,
          name: n("Verbleibende Umsatzsteuer-Vorauszahlung (+) / verbleibender Überschuss (−)", "Remaining VAT advance payment (+) / credit (−)", "Остаток к уплате (+) / к возмещению (−)"),
          tax: [b("L48", "tax"), b("39", "tax", -1)],
        },
      ],
    },
    {
      name: n("I. Ergänzende Angaben zu Minderungen nach § 17 UStG", "I. Supplementary information on reductions under § 17", "I. Дополнительно об уменьшениях по § 17"),
      boxes: [
        base("50", "51", n("Minderung der Bemessungsgrundlage (in den Zeilen 13 bis 18 enthalten)", "Reduction of the taxable amount (included in lines 13–18)", "Уменьшение базы (входит в строки 13–18)")),
        tax("37", "52", n("Minderung der abziehbaren Vorsteuerbeträge (in Zeile 38 sowie in den Zeilen 42 und 43 enthalten)", "Reduction of deductible input tax (included in lines 38, 42, 43)", "Уменьшение вычета (входит в строки 38, 42 и 43)")),
      ],
    },
  ],
};
