import type { FormBox, FormTerm, ReturnForm } from "../return-form.js";

// Австрия: Umsatzsteuervoranmeldung U 30 (слайс LA). Графы и их номера (Kennzahl)
// сверены 01.01.2027 с бланком BMF «U 30-PDF-2026, Version vom 13.03.2026» —
// https://formulare.bmf.gv.at/service/formulare/inter-Steuern/pdfs/2026/U30.pdf
// (копия бланка — trientes-artifacts/classification/bmf-U30-2026.pdf).
//
// Правила граф связывают их с налоговыми кодами пакета AT (слайс KZ). Графа без правила
// из книги не заполняется: Eigenverbrauch, Grundstücksumsätze, Kleinunternehmer,
// Bauleistungen, Einfuhrumsatzsteuer и прочее у нас своих кодов не имеют. Нулевая ставка
// на солнечные установки (Z0) своей графы на бланке 2026 года не имеет — она остаётся
// «не разнесено», решает консультант.

const c = (code: string, dir: "output" | "input", part: "base" | "tax", sign?: -1): FormTerm => ({ code, dir, part, ...(sign ? { sign } : {}) });
const b = (box: string, col: "base" | "tax", sign?: -1): FormTerm => ({ box, col, ...(sign ? { sign } : {}) });
const n = (de: string, en: string, ru: string) => ({ de, en, ru });

/** Графа ставки: база и налог одного кода. */
const rate = (id: string, line: string, code: string | null, de: string, en: string, ru: string, dir: "output" | "input" = "output"): FormBox => ({
  id, kz: id, line, name: n(de, en, ru),
  ...(code ? { base: [c(code, dir, "base")], tax: [c(code, dir, "tax")] } : {}),
});
const one = (id: string, line: string, name: ReturnType<typeof n>, col: "base" | "tax", terms?: FormTerm[]): FormBox => ({
  id, kz: id, line, name, ...(terms ? { [col]: terms } : {}),
});

const TAXFREE_WITH = ["011", "012", "015", "017", "018"];
const TAXFREE_WITHOUT = ["019", "016", "020"];
const RATES = ["022", "124", "029", "006", "037", "052", "007"];
const IG_RATES = ["072", "125", "073", "008", "088"];
const INPUT = ["060", "061", "083", "065", "066", "082", "087", "089", "064"];

export const AT_U30: ReturnForm = {
  key: "U30",
  name: n("Umsatzsteuervoranmeldung (U 30)", "VAT advance return (U 30)", "Предварительная декларация НДС (U 30)"),
  version: "U 30-PDF-2026, Version vom 13.03.2026",
  source: "https://formulare.bmf.gv.at/service/formulare/inter-Steuern/pdfs/2026/U30.pdf",
  // Бланк спрашивает входной налог, а не базу закупок; у обратного начисления — только налог.
  ignore: [{ dir: "input", part: "base" }, { code: "RC20", dir: "output", part: "base" }],
  sections: [
    {
      name: n("Lieferungen, sonstige Leistungen und Eigenverbrauch", "Supplies, services and own use", "Поставки, услуги и собственное потребление"),
      boxes: [
        one("000", "4.1", n(
          "Gesamtbetrag der Bemessungsgrundlage für Lieferungen und sonstige Leistungen einschließlich Anzahlungen",
          "Total taxable amount of supplies and services, including advance payments",
          "Общая база поставок и услуг, включая авансы"), "base",
          ["N20", "R4_9", "R10", "R13", "EX", "EXP", "IG"].map((x) => c(x, "output", "base"))),
        one("001", "4.2", n("zuzüglich Eigenverbrauch", "plus own use", "плюс собственное потребление"), "base"),
        one("021", "4.3", n(
          "abzüglich Umsätze, für die die Steuerschuld auf den Leistungsempfänger übergegangen ist",
          "less supplies where the tax liability passed to the recipient",
          "минус обороты, по которым налог переходит к получателю"), "base"),
        { id: "L4.4", line: "4.4", name: n("Summe", "Total", "Итого"), base: [b("000", "base"), b("001", "base"), b("021", "base", -1)] },
      ],
    },
    {
      name: n("Davon steuerfrei MIT Vorsteuerabzug bzw. Nullsatz", "Of which tax-free WITH input tax deduction or zero rate", "Из них без налога С вычетом входного налога или по нулевой ставке"),
      boxes: [
        one("011", "4.5", n("§ 6 Abs. 1 Z 1 iVm § 7 (Ausfuhrlieferungen)", "Export supplies (§ 6(1)(1) with § 7)", "Вывоз (§ 6 абз. 1 п. 1 с § 7)"), "base", [c("EXP", "output", "base")]),
        one("012", "4.6", n("§ 6 Abs. 1 Z 1 iVm § 8 (Lohnveredelungen)", "Processing of goods for export (§ 8)", "Переработка товаров на вывоз (§ 8)"), "base"),
        one("015", "4.7", n(
          "§ 6 Abs. 1 Z 2 bis 6 sowie § 23 Abs. 5 (Seeschifffahrt, Luftfahrt, … Reisevorleistungen im Drittlandsgebiet usw.)",
          "§ 6(1)(2)–(6) and § 23(5): shipping, aviation, travel services in third countries etc.",
          "§ 6 абз. 1 п. 2–6 и § 23 абз. 5: морские и воздушные перевозки, туруслуги в третьих странах и др."), "base"),
        one("017", "4.8", n("Art. 6 Abs. 1 (innergemeinschaftliche Lieferungen)", "Intra-EU supplies (Art. 6(1))", "Поставки в другие страны ЕС (ст. 6 абз. 1)"), "base", [c("IG", "output", "base")]),
        one("018", "4.9", n("Art. 6 Abs. 1, Lieferungen neuer Fahrzeuge an Abnehmer ohne UID-Nummer", "New vehicles to buyers without a VAT ID (Art. 6(1))", "Новые транспортные средства покупателям без номера плательщика (ст. 6 абз. 1)"), "base"),
      ],
    },
    {
      name: n("Davon steuerfrei OHNE Vorsteuerabzug", "Of which tax-free WITHOUT input tax deduction", "Из них без налога БЕЗ вычета входного налога"),
      boxes: [
        one("019", "4.10", n("§ 6 Abs. 1 Z 9 lit. a (Grundstücksumsätze)", "Real estate transactions (§ 6(1)(9)(a))", "Операции с земельными участками (§ 6 абз. 1 п. 9 лит. a)"), "base"),
        one("016", "4.11", n("§ 6 Abs. 1 Z 27 (Kleinunternehmer)", "Small business exemption (§ 6(1)(27))", "Малое предприятие (§ 6 абз. 1 п. 27)"), "base"),
        one("020", "4.12", n("übrige steuerfreie Umsätze ohne Vorsteuerabzug", "Other tax-free supplies without input tax deduction", "Прочие освобождённые обороты без вычета"), "base", [c("EX", "output", "base")]),
        {
          id: "L4.13", line: "4.13",
          name: n("Gesamtbetrag der steuerpflichtigen Lieferungen, sonstigen Leistungen und Eigenverbrauch", "Total taxable supplies, services and own use", "Всего облагаемых поставок, услуг и собственного потребления"),
          base: [b("L4.4", "base"), ...[...TAXFREE_WITH, ...TAXFREE_WITHOUT].map((x) => b(x, "base", -1))],
        },
      ],
    },
    {
      name: n("Davon sind zu versteuern mit", "Of which taxable at", "Из них облагается по ставке"),
      boxes: [
        rate("022", "4.14", "N20", "20 % Normalsteuersatz", "20 % standard rate", "20 % — основная ставка"),
        rate("124", "4.15", "R4_9", "4,9 % ermäßigter Steuersatz", "4.9 % reduced rate", "4,9 % — пониженная ставка"),
        rate("029", "4.16", "R10", "10 % ermäßigter Steuersatz", "10 % reduced rate", "10 % — пониженная ставка"),
        rate("006", "4.17", "R13", "13 % ermäßigter Steuersatz", "13 % reduced rate", "13 % — пониженная ставка"),
        rate("037", "4.18", null, "19 % für Jungholz und Mittelberg", "19 % for Jungholz and Mittelberg", "19 % — Юнгхольц и Миттельберг"),
        rate("052", "4.19", null, "10 % Zusatzsteuer für pauschalierte land- und forstwirtschaftliche Betriebe", "10 % additional tax, flat-rate farms", "10 % — доп. налог для фермерских хозяйств на паушальной схеме"),
        rate("007", "4.20", null, "7 % Zusatzsteuer für pauschalierte land- und forstwirtschaftliche Betriebe", "7 % additional tax, flat-rate farms", "7 % — доп. налог для фермерских хозяйств на паушальной схеме"),
      ],
    },
    {
      name: n("Weiters zu versteuern", "Further tax due", "Прочий налог к уплате"),
      boxes: [
        one("056", "4.21", n("Steuerschuld gemäß § 11 Abs. 12 und 14, § 16 Abs. 2 sowie Art. 7 Abs. 4", "Tax due under § 11(12) and (14), § 16(2), Art. 7(4)", "Налог по § 11 абз. 12 и 14, § 16 абз. 2, ст. 7 абз. 4"), "tax"),
        one("057", "4.22", n("Steuerschuld gemäß § 19 Abs. 1 zweiter Satz, § 19 Abs. 1c, 1e sowie Art. 25 Abs. 5", "Reverse charge tax due (§ 19(1) second sentence, (1c), (1e), Art. 25(5))", "Налог по обратному начислению (§ 19 абз. 1 второе предложение, 1c, 1e, ст. 25 абз. 5)"), "tax", [c("RC20", "output", "tax")]),
        one("048", "4.23", n("Steuerschuld gemäß § 19 Abs. 1a (Bauleistungen)", "Reverse charge, construction services (§ 19(1a))", "Обратное начисление, строительные работы (§ 19 абз. 1a)"), "tax"),
        one("044", "4.24", n("Steuerschuld gemäß § 19 Abs. 1b (Sicherungseigentum, Vorbehaltseigentum, Zwangsversteigerung)", "Reverse charge § 19(1b): collateral, retention of title, forced sale", "Обратное начисление § 19 абз. 1b: залог, удержание права, принудительные торги"), "tax"),
        one("032", "4.25", n("Steuerschuld gemäß § 19 Abs. 1d (Schrott und Abfallstoffe, Mobilfunkgeräte, Metalle, Anlagegold usw.)", "Reverse charge § 19(1d): scrap, mobile phones, metals, investment gold etc.", "Обратное начисление § 19 абз. 1d: лом, мобильные устройства, металлы, инвестиционное золото и др."), "tax"),
      ],
    },
    {
      name: n("Innergemeinschaftliche Erwerbe", "Intra-EU acquisitions", "Приобретения в других странах ЕС"),
      boxes: [
        one("070", "4.26", n("Gesamtbetrag der Bemessungsgrundlagen für innergemeinschaftliche Erwerbe", "Total taxable amount of intra-EU acquisitions", "Общая база приобретений в ЕС"), "base", [c("IE20", "output", "base")]),
        one("071", "4.27", n("Davon steuerfrei gemäß Art. 6 Abs. 2", "Of which tax-free (Art. 6(2))", "Из них без налога (ст. 6 абз. 2)"), "base"),
        { id: "L4.28", line: "4.28", name: n("Gesamtbetrag der steuerpflichtigen innergemeinschaftlichen Erwerbe", "Total taxable intra-EU acquisitions", "Всего облагаемых приобретений в ЕС"), base: [b("070", "base"), b("071", "base", -1)] },
        rate("072", "4.29", "IE20", "20 % Normalsteuersatz", "20 % standard rate", "20 % — основная ставка"),
        rate("125", "4.30", null, "4,9 % ermäßigter Steuersatz", "4.9 % reduced rate", "4,9 % — пониженная ставка"),
        rate("073", "4.31", null, "10 % ermäßigter Steuersatz", "10 % reduced rate", "10 % — пониженная ставка"),
        rate("008", "4.32", null, "13 % ermäßigter Steuersatz", "13 % reduced rate", "13 % — пониженная ставка"),
        rate("088", "4.33", null, "19 % für Jungholz und Mittelberg", "19 % for Jungholz and Mittelberg", "19 % — Юнгхольц и Миттельберг"),
        one("076", "4.34", n("Erwerbe gemäß Art. 3 Abs. 8 zweiter Satz, im Bestimmungsland besteuert", "Acquisitions under Art. 3(8) second sentence taxed in the destination state", "Приобретения по ст. 3 абз. 8 второе предложение, облагаемые в стране назначения"), "base"),
        one("077", "4.35", n("Erwerbe gemäß Art. 3 Abs. 8 zweiter Satz, die gemäß Art. 25 Abs. 2 im Inland als besteuert gelten", "Acquisitions under Art. 3(8) deemed taxed at home (Art. 25(2))", "Приобретения по ст. 3 абз. 8, считающиеся облагаемыми внутри страны (ст. 25 абз. 2)"), "base"),
      ],
    },
    {
      name: n("Berechnung der abziehbaren Vorsteuer", "Deductible input tax", "Входной налог к вычету"),
      boxes: [
        one("060", "5.1", n("Gesamtbetrag der Vorsteuern (ohne die nachstehend gesondert anzuführenden Beträge)", "Total input tax (excluding the amounts listed separately below)", "Общий входной налог (без сумм, указанных отдельно ниже)"), "tax",
          ["N20", "R4_9", "R10", "R13"].map((x) => c(x, "input", "tax"))),
        one("061", "5.2", n("Vorsteuern betreffend die entrichtete Einfuhrumsatzsteuer (§ 12 Abs. 1 Z 2 lit. a)", "Input tax: import VAT paid (§ 12(1)(2)(a))", "Вычет: уплаченный импортный НДС (§ 12 абз. 1 п. 2 лит. a)"), "tax"),
        one("083", "5.3", n("Vorsteuern betreffend die auf dem Abgabenkonto verbuchte Einfuhrumsatzsteuer (§ 12 Abs. 1 Z 2 lit. b)", "Input tax: import VAT booked on the tax account (§ 12(1)(2)(b))", "Вычет: импортный НДС на налоговом счёте (§ 12 абз. 1 п. 2 лит. b)"), "tax"),
        one("065", "5.4", n("Vorsteuern aus dem innergemeinschaftlichen Erwerb", "Input tax on intra-EU acquisitions", "Вычет по приобретениям в ЕС"), "tax", [c("IE20", "input", "tax")]),
        one("066", "5.5", n("Vorsteuern betreffend die Steuerschuld gemäß § 19 Abs. 1 zweiter Satz, § 19 Abs. 1c, 1e sowie Art. 25 Abs. 5", "Input tax on reverse charge (§ 19(1) second sentence, (1c), (1e), Art. 25(5))", "Вычет по обратному начислению (§ 19 абз. 1 второе предложение, 1c, 1e, ст. 25 абз. 5)"), "tax", [c("RC20", "input", "tax")]),
        one("082", "5.6", n("Vorsteuern betreffend die Steuerschuld gemäß § 19 Abs. 1a (Bauleistungen)", "Input tax on reverse charge, construction (§ 19(1a))", "Вычет по обратному начислению, строительство (§ 19 абз. 1a)"), "tax"),
        one("087", "5.7", n("Vorsteuern betreffend die Steuerschuld gemäß § 19 Abs. 1b", "Input tax on reverse charge § 19(1b)", "Вычет по обратному начислению § 19 абз. 1b"), "tax"),
        one("089", "5.8", n("Vorsteuern betreffend die Steuerschuld gemäß § 19 Abs. 1d", "Input tax on reverse charge § 19(1d)", "Вычет по обратному начислению § 19 абз. 1d"), "tax"),
        one("064", "5.9", n("Vorsteuern für innergemeinschaftliche Lieferungen neuer Fahrzeuge von Fahrzeuglieferern gemäß Art. 2", "Input tax, intra-EU supplies of new vehicles (Art. 2)", "Вычет по поставкам новых транспортных средств в ЕС (ст. 2)"), "tax"),
        one("062", "5.10", n("Davon nicht abzugsfähig gemäß § 12 Abs. 3 iVm Abs. 4 und 5", "Of which non-deductible (§ 12(3) with (4) and (5))", "Из них не подлежит вычету (§ 12 абз. 3 с абз. 4 и 5)"), "tax"),
        one("063", "5.11", n("Berichtigung gemäß § 12 Abs. 10 und 11", "Adjustment under § 12(10) and (11)", "Корректировка по § 12 абз. 10 и 11"), "tax"),
        one("067", "5.12", n("Berichtigung gemäß § 16", "Adjustment under § 16", "Корректировка по § 16"), "tax"),
        {
          id: "L5.13", line: "5.13", name: n("Gesamtbetrag der abziehbaren Vorsteuer", "Total deductible input tax", "Всего входного налога к вычету"),
          tax: [...INPUT.map((x) => b(x, "tax")), b("062", "tax", -1), b("063", "tax"), b("067", "tax")],
        },
      ],
    },
    {
      name: n("Sonstige Berichtigungen und Zahllast", "Other adjustments and amount payable", "Прочие корректировки и итог"),
      boxes: [
        one("090", "6", n("Sonstige Berichtigungen", "Other adjustments", "Прочие корректировки"), "tax"),
        {
          id: "095", kz: "095", line: "7", result: true,
          name: n("Vorauszahlung (+) / Überschuss (−)", "Amount payable (+) / credit (−)", "К уплате (+) / к возмещению (−)"),
          tax: [
            ...RATES.map((x) => b(x, "tax")),
            ...["056", "057", "048", "044", "032"].map((x) => b(x, "tax")),
            ...IG_RATES.map((x) => b(x, "tax")),
            b("L5.13", "tax", -1),
            b("090", "tax"),
          ],
        },
      ],
    },
  ],
};
