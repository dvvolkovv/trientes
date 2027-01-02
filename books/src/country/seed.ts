import type { PackValues } from "./params.js";
import type { TaxCode } from "./tax-codes.js";
import type { ReturnForm } from "./return-form.js";
import { AT_U30 } from "./forms/at-u30.js";
import { DE_USTVA } from "./forms/de-ustva.js";

// Посев страновых пакетов (слайс KM). Это наши подсказки, собранные из официальных
// источников, — не закон: пакет «не проверен», пока его не подписал консультант страны.
// Повторный посев не затирает того, что поправили руками (см. seedPacks).

export type SeedPack = { country: string; currency: string; checkedOn: string; values: PackValues; taxCodes?: TaxCode[]; returnForm?: ReturnForm };

const RIS = (law: string, para: string) => `https://www.ris.bka.gv.at/NormDokument.wxe?Abfrage=Bundesnormen&Gesetzesnummer=${law}&Paragraf=${para}`;
const USTG = "10004873", BAO = "10003940", ESTG = "10004570";

const AT: SeedPack = {
  country: "AT", currency: "EUR", checkedOn: "2026-12-31",
  values: {
    vat_rates: {
      value: [
        { rate: 20, note: "Normalsteuersatz" },
        { rate: 13 },
        { rate: 10 },
        { rate: 4.9, from: "2026-07-01", note: "ausgewählte Grundnahrungsmittel, Anlage 3 UStG" },
        { rate: 0 },
      ],
      source: RIS(USTG, "10"),
      note: {
        en: "20 % standard, 13 % and 10 % reduced; since 1 July 2026 4.9 % on selected basic foods (BGBl I 2026/37, list by Combined Nomenclature code). Which goods fall under which rate is the law's annex, not ours.",
        ru: "20 % — основная, 13 % и 10 % — пониженные; с 1 июля 2026 — 4,9 % на отдельные основные продукты (BGBl I 2026/37, список по кодам Комбинированной номенклатуры). Какой товар под какую ставку — решает приложение к закону, а не мы.",
      },
    },
    vat_small_business_limit: {
      value: "55000", source: "https://www.usp.gv.at/aktuelles/newsliste/kleinunternehmerregelung-ab-2025.html",
      note: { en: "Gross turnover of the previous and the current year (since 2025).", ru: "Брутто-оборот прошлого и текущего года (с 2025)." },
    },
    vat_small_business_tolerance: {
      value: 10, source: "https://www.usp.gv.at/aktuelles/newsliste/kleinunternehmerregelung-ab-2025.html",
      note: { en: "Exceeding by up to 10 % (60,500 €) keeps the exemption until the end of the year.", ru: "Превышение до 10 % (60 500 €) сохраняет освобождение до конца года." },
    },
    vat_filing_period: {
      value: "quarterly", source: RIS(USTG, "21"),
      note: { en: "Monthly return (UVA) when the previous year's turnover exceeded the threshold below.", ru: "Ежемесячная декларация (UVA), если оборот прошлого года выше порога ниже." },
    },
    vat_monthly_threshold: {
      value: "100000", source: RIS(USTG, "21"),
      note: { en: "Turnover of the previous year.", ru: "Оборот прошлого года." },
    },
    vat_filing_due: {
      value: "15th day of the second month after the period", source: RIS(USTG, "21"),
      note: { ru: "15-е число второго месяца после периода." },
    },
    vat_annual_due: {
      value: "30 April of the following year; 30 June when filed electronically", source: RIS(BAO, "134"),
      note: { ru: "30 апреля следующего года; 30 июня при подаче через FinanzOnline." },
    },
    invoice_small_limit: {
      value: "400", source: RIS(USTG, "11"),
      note: { en: "Small-amount invoice (gross): fewer mandatory fields.", ru: "Счёт на малую сумму (брутто): обязательных полей меньше." },
    },
    invoice_required_fields: {
      value: [
        "Name und Anschrift des Unternehmers", "Name und Anschrift des Empfängers", "UID des Unternehmers",
        "UID des Empfängers (über 10.000 € brutto)", "Menge und handelsübliche Bezeichnung", "Tag oder Zeitraum der Lieferung/Leistung",
        "Entgelt nach Steuersätzen", "Steuersatz und Steuerbetrag", "Ausstellungsdatum", "Fortlaufende Rechnungsnummer",
      ],
      source: RIS(USTG, "11"),
    },
    einvoice_b2g: {
      value: ["ebInterface", "PEPPOL BIS Billing 3.0 (UBL)"], source: "https://www.erechnung.gv.at",
      note: { en: "Invoices to federal bodies only electronically, via e-rechnung.gv.at (since 2014).", ru: "Счета федеральным органам — только электронно, через e-rechnung.gv.at (с 2014)." },
    },
    einvoice_b2b_required: {
      value: false,
      note: { en: "Not mandatory between businesses yet; the EU ViDA package plans it later.", ru: "Между предприятиями пока не обязательно; пакет ЕС ViDA планирует это позже." },
    },
    crypto_method: {
      value: "AVERAGE", source: "https://www.bmf.gv.at/themen/steuern/sparen-veranlagen/steuerliche-behandlung-von-kryptowaehrungen.html",
      note: {
        en: "Moving average price in euro for coins acquired after 31 Dec 2022 (§ 2 KryptowährungsVO, BGBl II 2022/455).",
        ru: "Скользящая средняя в евро для монет, полученных после 31.12.2022 (§ 2 KryptowährungsVO, BGBl II 2022/455).",
      },
    },
    crypto_pool: {
      value: "wallet", source: "https://www.ris.bka.gv.at/Dokumente/BgblAuth/BGBLA_2022_II_455/BGBLA_2022_II_455.html",
      note: {
        en: "The average is kept per wallet for the same coin. Trientes Books keeps one pool per organisation — check with your advisor.",
        ru: "Средняя считается по каждому кошельку отдельно. Trientes Books держит один пул на организацию — уточните у консультанта.",
      },
    },
    crypto_gains_rate: {
      value: 27.5, source: RIS(ESTG, "27a"),
      note: { en: "Special rate for private crypto income; companies pay corporate tax instead.", ru: "Особая ставка для частных лиц; компании платят налог на прибыль." },
    },
    fiscal_required: {
      value: true, source: "https://www.bmf.gv.at/themen/steuern/fuer-unternehmen/registrierkassen.html",
      note: { en: "Required when both limits below are exceeded per business (net).", ru: "Обязательна, когда превышены оба порога ниже (нетто, на одно предприятие)." },
    },
    fiscal_turnover_limit: { value: "15000", source: "https://www.usp.gv.at/themen/steuern-finanzen/steuerliche-rechte-und-pflichten/registrierkassen/registrierkassenpflicht.html" },
    fiscal_cash_limit: { value: "7500", source: "https://www.usp.gv.at/themen/steuern-finanzen/steuerliche-rechte-und-pflichten/registrierkassen/registrierkassenpflicht.html" },
    fiscal_note: {
      value: "Registrierkasse mit Signaturerstellungseinheit, in FinanzOnline gemeldet (RKSV); Belegerteilungspflicht",
      source: "https://www.bmf.gv.at/themen/steuern/fuer-unternehmen/registrierkassen.html",
      note: { ru: "Касса с устройством подписи, зарегистрированная в FinanzOnline (RKSV); чек обязателен. Trientes Books фискальной подписи не ставит." },
    },
    // Зарплата (слайс LJ), сверено 02.01.2027.
    payroll_si_employee: {
      value: 18.07, source: "https://www.wko.at/entlohnung/beitragswesen-dienstnehmer-2027",
      note: { en: "Employee share: health 3.87, pension 10.25, unemployment 2.95, housing 0.5, chamber 0.5. Low earners pay a reduced unemployment share (0.5–2.5 % up to €2,751) — not modelled; check.", ru: "Доля работника: здоровье 3,87, пенсия 10,25, безработица 2,95, жильё 0,5, палата 0,5. При малом доходе взнос на безработицу снижен (0,5–2,5 % до 2 751 €) — это не считается, проверьте." },
    },
    payroll_si_employer: {
      value: 21.065, source: "https://www.wko.at/entlohnung/beitragswesen-dienstnehmer-2027",
      note: { en: "Employer share of social insurance only. Not included: MV/BV 1.53 %, DB 3.615 %, DZ (by state) and municipal tax 3 % — book them separately.", ru: "Только соцстрахование работодателя. Не входят: BV 1,53 %, DB 3,615 %, DZ (по земле) и коммунальный налог 3 % — их проводят отдельно." },
    },
    payroll_si_ceiling: {
      value: "7410", source: "https://kpmg.com/at/de/media/newsletter/tax-news/2026/10/tn-kmu-sozialversicherungswerte-2027.html",
      note: { en: "Monthly Höchstbeitragsgrundlage 2027 — expected value, not yet in the Federal Law Gazette at the time of checking.", ru: "Höchstbeitragsgrundlage 2027 в месяц — ожидаемое значение, на день сверки ещё не в BGBl." },
    },
    payroll_si_floor: {
      value: "551.1", source: "https://www.wko.at/entlohnung/beitragswesen-dienstnehmer-2027",
      note: { en: "Geringfügigkeitsgrenze: below it the employee pays no social insurance. For marginal employment the employer pays only accident insurance (and possibly a lump sum) — adjust the employer share by hand.", ru: "Geringfügigkeitsgrenze: ниже неё работник взносов не платит. При малой занятости работодатель платит только страхование от несчастных случаев (и, возможно, паушальный взнос) — долю работодателя поправьте руками." },
    },
    payroll_tax_mode: { value: "brackets" },
    payroll_tax_brackets: {
      value: [{ from: 0, rate: 0 }, { from: 13846, rate: 20 }, { from: 22491, rate: 30 }, { from: 37285, rate: 40 }, { from: 71960, rate: 48 }, { from: 107236, rate: 50 }, { from: 1000000, rate: 55 }],
      source: "https://ris.bka.gv.at/Dokumente/BgblAuth/BGBLA_2026_II_260/BGBLA_2026_II_260.rtf",
      note: { en: "Tariff 2027 (§ 33 EStG, indexed, BGBl. II 260/2026). The estimate ignores tax credits (Verkehrsabsetzbetrag and others), so it is slightly too high — check.", ru: "Тариф 2027 (§ 33 EStG, индексирован, BGBl. II 260/2026). Оценка не учитывает вычеты (Verkehrsabsetzbetrag и другие) и поэтому чуть выше настоящей — проверьте." },
    },
    payroll_salaries_per_year: {
      value: 14,
      note: { en: "13th and 14th salaries are taxed separately (§ 67 EStG: €620 free, then 6 %) — enter them as a separate month line by hand.", ru: "13-я и 14-я зарплаты облагаются отдельно (§ 67 EStG: 620 € без налога, дальше 6 %) — их вносят отдельной строкой руками." },
    },
    payroll_note: { value: "Estimate only: check every payroll with your payroll advisor (Lohnverrechnung) before paying." },
    retention_years: { value: 7, source: RIS(BAO, "132") },
    saft_variant: {
      value: "SAF-T AT on request of the tax audit",
      note: { en: "Not checked against the BMF format yet.", ru: "С форматом BMF ещё не сверено." },
    },
    chart_standard: { value: "Einheitskontenrahmen (EKR), classes 0–9" },
    rates_source: { value: "ECB euro foreign exchange reference rates", source: "https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html" },
  },
};

// Налоговые коды Австрии (слайс KZ, сверено 01.01.2027 по UStG 1994 на RIS). Графы UVA к
// кодам привяжет шаблон декларации — здесь только что это за оборот.
const UST_GF = "https://www.ris.bka.gv.at/GeltendeFassung.wxe?Abfrage=Bundesnormen&Gesetzesnummer=10004873";
AT.taxCodes = [
  { code: "N20", kind: "STANDARD", direction: "BOTH", rate: 20, source: RIS(USTG, "10"), name: { en: "Standard rate 20 %", ru: "Основная ставка 20 %", de: "Normalsteuersatz 20 %" } },
  { code: "R13", kind: "REDUCED", direction: "BOTH", rate: 13, source: RIS(USTG, "10"), name: { en: "Reduced rate 13 %", ru: "Пониженная ставка 13 %", de: "Ermäßigter Steuersatz 13 %" } },
  { code: "R10", kind: "REDUCED", direction: "BOTH", rate: 10, source: RIS(USTG, "10"), name: { en: "Reduced rate 10 %", ru: "Пониженная ставка 10 %", de: "Ermäßigter Steuersatz 10 %" } },
  { code: "R4_9", kind: "REDUCED", direction: "BOTH", rate: 4.9, from: "2026-07-01", source: RIS(USTG, "10"), name: { en: "Basic foods 4.9 %", ru: "Основные продукты 4,9 %", de: "Grundnahrungsmittel 4,9 %" } },
  { code: "Z0", kind: "ZERO", direction: "BOTH", rate: 0, source: RIS(USTG, "28"), name: { en: "Zero rate (solar installations)", ru: "Нулевая ставка (солнечные установки)", de: "Nullsteuersatz (Photovoltaik)" } },
  { code: "EX", kind: "EXEMPT", direction: "BOTH", rate: null, source: RIS(USTG, "6"), name: { en: "Exempt (§ 6 UStG)", ru: "Освобождено (§ 6 UStG)", de: "Steuerfrei (§ 6 UStG)" } },
  { code: "EXP", kind: "EXPORT", direction: "OUTPUT", rate: null, source: RIS(USTG, "7"), name: { en: "Export supply", ru: "Вывоз за пределы ЕС", de: "Ausfuhrlieferung" } },
  { code: "IG", kind: "INTRA_EU_SUPPLY", direction: "OUTPUT", rate: null, source: UST_GF, name: { en: "Intra-EU supply (Art. 7 BMR)", ru: "Поставка в другую страну ЕС (ст. 7 BMR)", de: "Innergemeinschaftliche Lieferung" } },
  { code: "IE20", kind: "INTRA_EU_ACQUISITION", direction: "INPUT", rate: 20, source: UST_GF, name: { en: "Intra-EU acquisition 20 % (Art. 1 BMR)", ru: "Приобретение в ЕС 20 % (ст. 1 BMR)", de: "Innergemeinschaftlicher Erwerb 20 %" } },
  { code: "RC20", kind: "REVERSE_CHARGE", direction: "INPUT", rate: 20, source: RIS(USTG, "19"), name: { en: "Reverse charge 20 % (§ 19 UStG)", ru: "Обратное начисление 20 % (§ 19 UStG)", de: "Reverse Charge 20 % (§ 19 UStG)" } },
];

// Шаблон декларации (слайс LA): UVA по бланку BMF 2026.
AT.returnForm = AT_U30;

// Германия (слайс KW, сверено 01.01.2027 по gesetze-im-internet.de, BMF и DIHK).
const GII = (law: string, para: string) => `https://www.gesetze-im-internet.de/${law}/__${para}.html`;
const DE: SeedPack = {
  country: "DE", currency: "EUR", checkedOn: "2027-01-01",
  values: {
    vat_rates: {
      value: [
        { rate: 19, note: "Regelsteuersatz" },
        { rate: 7, note: "ermäßigt, Anlage 2 UStG; Speisen in der Gastronomie seit 2026-01-01" },
        { rate: 0, note: "Photovoltaikanlagen, § 12 Abs. 3 UStG" },
      ],
      source: GII("ustg_1980", "12"),
      note: {
        en: "19 % standard, 7 % reduced (goods of Annex 2, and since 1 January 2026 permanently food served in restaurants — drinks stay at 19 %, Steueränderungsgesetz 2025, BGBl. I 2025 No. 363); 0 % on solar installations.",
        ru: "19 % — основная, 7 % — пониженная (товары приложения 2, а с 1 января 2026 навсегда и еда в ресторанах — напитки остаются 19 %, Steueränderungsgesetz 2025, BGBl. I 2025 Nr. 363); 0 % на солнечные установки.",
      },
    },
    vat_small_business_limit: {
      value: "25000", source: GII("ustg_1980", "19"),
      note: {
        en: "Net turnover of the previous year; in the current year it must not exceed 100,000 € — crossing that ends the exemption at once (since 2025). There is no tolerance band.",
        ru: "Нетто-оборот прошлого года; в текущем он не должен превысить 100 000 € — превышение сразу прекращает освобождение (с 2025). Допуска сверх порога нет.",
      },
    },
    vat_filing_period: {
      value: "quarterly", source: GII("ustg_1980", "18"),
      note: {
        en: "Monthly when last year's VAT payable exceeded the threshold below; up to 2,000 € the tax office may waive advance returns.",
        ru: "Ежемесячно, если налог к уплате за прошлый год выше порога ниже; до 2 000 € налоговая может освободить от предварительных деклараций.",
      },
    },
    vat_monthly_threshold: {
      value: "9000", source: GII("ustg_1980", "18"),
      note: { en: "VAT payable of the previous year (Zahllast), not turnover; since 2025.", ru: "Налог к уплате за прошлый год (Zahllast), а не оборот; с 2025." },
    },
    vat_filing_due: {
      value: "10th day after the end of the period; one month later with a permanent extension (Dauerfristverlängerung)",
      source: GII("ustdv_1980", "46"),
      note: { ru: "10-е число после окончания периода; на месяц позже при постоянном продлении (Dauerfristverlängerung)." },
    },
    vat_annual_due: {
      value: "31 July of the following year; later when filed by a tax advisor", source: GII("ao_1977", "149"),
      note: { ru: "31 июля следующего года; позже, если подаёт налоговый консультант." },
    },
    invoice_small_limit: {
      value: "250", source: GII("ustdv_1980", "33"),
      note: { en: "Small-amount invoice (gross): fewer mandatory fields; exempt from the e-invoice duty.", ru: "Счёт на малую сумму (брутто): полей меньше, и электронным он быть не обязан." },
    },
    invoice_required_fields: {
      value: [
        "Name und Anschrift des Leistenden", "Name und Anschrift des Leistungsempfängers", "Steuernummer oder USt-IdNr. des Leistenden",
        "Ausstellungsdatum", "Fortlaufende Rechnungsnummer", "Menge und Art der Lieferung / Umfang und Art der Leistung",
        "Zeitpunkt der Lieferung oder Leistung", "Entgelt nach Steuersätzen", "Steuersatz und Steuerbetrag oder Hinweis auf Steuerbefreiung",
      ],
      source: GII("ustg_1980", "14"),
    },
    einvoice_b2g: {
      value: ["XRechnung", "ZUGFeRD (EN 16931)"], source: "https://www.e-rechnung-bund.de",
      note: { en: "Invoices to federal bodies electronically via ZRE or OZG-RE.", ru: "Счета федеральным органам — электронно, через ZRE или OZG-RE." },
    },
    einvoice_b2b_required: {
      value: true,
      source: "https://www.dihk.de/de/serviceportal/fuer-gewerbetreibende-unternehmer/recht-regeln-und-sicherheit/e-rechnung-2027-endet-fuer-groessere-betriebe-die-allgemeine-uebergangsfrist--194590",
      note: {
        en: "Receiving e-invoices is mandatory since 2025. Issuing: since 1 January 2027 for businesses with more than 800,000 € turnover in 2026; for everyone else paper or PDF (with consent) until the end of 2027, then mandatory from 2028. A proposal to postpone to 2028 was discussed in 2026 and not adopted as of this check.",
        ru: "Принимать электронные счета обязательно с 2025. Выставлять: с 1 января 2027 — при обороте 2026 года больше 800 000 €; остальным бумага или PDF (с согласия получателя) до конца 2027, с 2028 — всем. Перенос на 2028 обсуждали в 2026, на дату сверки не принят.",
      },
    },
    crypto_method: {
      value: "FIFO", source: "https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Einkommensteuer/2025-03-06-einzelfragen-kryptowerte.html",
      note: {
        en: "Individual identification first; where not possible, FIFO per wallet (BMF letter of 6 March 2025). Private disposals after one year of holding are tax-free (§ 23 EStG).",
        ru: "Сначала поштучно; если нельзя — FIFO по кошельку (письмо BMF от 6 марта 2025). Частная продажа после года владения не облагается (§ 23 EStG).",
      },
    },
    crypto_pool: {
      value: "wallet", source: "https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Einkommensteuer/2025-03-06-einzelfragen-kryptowerte.html",
      note: {
        en: "The order of use is kept per wallet. Trientes Books keeps one pool per organisation — check with your advisor.",
        ru: "Порядок выбытия считается по каждому кошельку. Trientes Books держит один пул на организацию — уточните у консультанта.",
      },
    },
    fiscal_required: {
      value: false, source: GII("ao_1977", "146a"),
      note: {
        en: "No duty to use a cash register; but an electronic register must have a certified security module (TSE), issue a receipt and be reported to the tax office (KassenSichV).",
        ru: "Обязанности иметь кассу нет; но электронная касса обязана иметь сертифицированный модуль защиты (TSE), выдавать чек и быть заявлена в налоговую (KassenSichV).",
      },
    },
    fiscal_note: {
      value: "Technische Sicherheitseinrichtung (TSE), Belegausgabepflicht, Mitteilung elektronischer Kassen an das Finanzamt; DSFinV-K export",
      source: "https://www.gesetze-im-internet.de/kassensichv/",
      note: { ru: "Модуль TSE, обязанность выдать чек, заявление электронной кассы в налоговую; выгрузка DSFinV-K. Trientes Books фискальной подписи не ставит." },
    },
    // Зарплата (слайс LJ), сверено 02.01.2027.
    payroll_si_employee: {
      value: 21.15, source: "https://www.bundesgesundheitsministerium.de/presse/pressemitteilungen/zusatzbeitragssatz-gkv-2027-festgelegt.html",
      note: { en: "Employee share 2027: pension 9.3, unemployment 1.3, health 7.3 + half the average Zusatzbeitrag 1.45, care 1.8. Childless employees pay care +0.9 (22.05 %). Each fund sets its own Zusatzbeitrag.", ru: "Доля работника 2027: пенсия 9,3, безработица 1,3, здоровье 7,3 + половина среднего дополнительного взноса 1,45, уход 1,8. Бездетные платят за уход ещё 0,9 (22,05 %). Свой дополнительный взнос у каждой кассы." },
    },
    payroll_si_employer: {
      value: 21.15, source: "https://www.tk.de/firmenkunden/versicherung/jahreswechsel/jw-beitraege-und-rechengroessen/pv-beitrag-2027-2148006",
      note: { en: "Employer share of the same branches. Not included: U1/U2 and insolvency levy, accident insurance (Berufsgenossenschaft).", ru: "Доля работодателя по тем же видам. Не входят: U1/U2, взнос на случай банкротства, страхование от несчастных случаев (BG)." },
    },
    payroll_si_floor: {
      value: "633", source: "https://www.barmer.de/firmenkunden/sozialversicherung/aenderungen-2027/sozialversicherungswerte-2027-1239210",
      note: { en: "Minijob limit 2027 (expected). A minijob has its own flat employer rates — adjust by hand.", ru: "Порог мини-работы 2027 (ожидаемый). У мини-работы свои паушальные ставки работодателя — поправьте руками." },
    },
    payroll_tax_mode: {
      value: "manual", source: "https://www.bundesfinanzministerium.de/Content/DE/Downloads/Steuern/Steuerarten/Lohnsteuer/Programmablaufplan/2026-10-08-PAP-2027-anlage-1-Entwurf.pdf",
      note: { en: "German wage tax is computed only by the official BMF program (PAP, § 39b EStG), and the 2027 PAP is not final yet — enter Lohnsteuer and Solidaritätszuschlag/church tax from your payroll program.", ru: "Налог с зарплаты в Германии считает только официальная программа BMF (PAP, § 39b EStG), а PAP 2027 ещё не окончательный — вводите Lohnsteuer, солидарный и церковный налог из программы расчёта." },
    },
    payroll_salaries_per_year: { value: 12 },
    payroll_note: {
      value: "Ceilings differ by branch (pension/unemployment €8,850, health/care €6,375 a month, expected) and are not applied — check pay above €6,375 by hand.",
    },
    retention_years: {
      value: 10, source: GII("ao_1977", "147"),
      note: {
        en: "Books, inventories and annual accounts 10 years; accounting vouchers such as invoices 8 years since 2025 (Bürokratieentlastungsgesetz IV).",
        ru: "Книги, описи и годовая отчётность — 10 лет; первичные документы, например счета, — 8 лет с 2025 (Bürokratieentlastungsgesetz IV).",
      },
    },
    saft_variant: {
      value: "No SAF-T; tax audit data access under GoBD (Z1–Z3) in a machine-readable format",
      note: { ru: "SAF-T нет; при проверке — доступ к данным по GoBD (Z1–Z3) в машиночитаемом виде." },
    },
    chart_standard: {
      value: "DATEV SKR03 or SKR04 (common practice, not prescribed by law)",
      note: { ru: "DATEV SKR03 или SKR04 (так принято, законом не предписано)." },
    },
    rates_source: {
      value: "ECB euro reference rates; for VAT on foreign-currency invoices the monthly rates published by the BMF may be used",
      source: GII("ustg_1980", "16"),
      note: { ru: "Курсы ЕЦБ; для НДС по счёту в другой валюте можно брать месячные курсы, публикуемые BMF (§ 16 Abs. 6 UStG)." },
    },
  },
};

// Остальные страны пока несут только ставки налога (копия реестра сайта
// `src/lib/tax/vat.ts`, сверено 05.12.2026). Дальше — по стране за раз, как Австрия.
// Налоговые коды Германии (слайс KZ, сверено 01.01.2027 по UStG на gesetze-im-internet.de).
DE.taxCodes = [
  { code: "S19", kind: "STANDARD", direction: "BOTH", rate: 19, source: GII("ustg_1980", "12"), name: { en: "Standard rate 19 %", ru: "Основная ставка 19 %", de: "Regelsteuersatz 19 %" } },
  { code: "R7", kind: "REDUCED", direction: "BOTH", rate: 7, source: GII("ustg_1980", "12"), name: { en: "Reduced rate 7 %", ru: "Пониженная ставка 7 %", de: "Ermäßigter Steuersatz 7 %" } },
  { code: "Z0", kind: "ZERO", direction: "BOTH", rate: 0, source: GII("ustg_1980", "12"), name: { en: "Zero rate (solar installations)", ru: "Нулевая ставка (солнечные установки)", de: "Nullsteuersatz (Photovoltaik)" } },
  { code: "EX", kind: "EXEMPT", direction: "BOTH", rate: null, source: GII("ustg_1980", "4"), name: { en: "Exempt (§ 4 UStG)", ru: "Освобождено (§ 4 UStG)", de: "Steuerfrei (§ 4 UStG)" } },
  { code: "EXP", kind: "EXPORT", direction: "OUTPUT", rate: null, source: GII("ustg_1980", "6"), name: { en: "Export supply (§ 6 UStG)", ru: "Вывоз за пределы ЕС (§ 6 UStG)", de: "Ausfuhrlieferung (§ 6 UStG)" } },
  { code: "IG", kind: "INTRA_EU_SUPPLY", direction: "OUTPUT", rate: null, source: GII("ustg_1980", "6a"), name: { en: "Intra-EU supply (§ 6a UStG)", ru: "Поставка в другую страну ЕС (§ 6a UStG)", de: "Innergemeinschaftliche Lieferung (§ 6a UStG)" } },
  { code: "IE19", kind: "INTRA_EU_ACQUISITION", direction: "INPUT", rate: 19, source: GII("ustg_1980", "1a"), name: { en: "Intra-EU acquisition 19 % (§ 1a UStG)", ru: "Приобретение в ЕС 19 % (§ 1a UStG)", de: "Innergemeinschaftlicher Erwerb 19 %" } },
  { code: "RC19", kind: "REVERSE_CHARGE", direction: "INPUT", rate: 19, source: GII("ustg_1980", "13b"), name: { en: "Reverse charge 19 % (§ 13b UStG)", ru: "Обратное начисление 19 % (§ 13b UStG)", de: "Steuerschuldnerschaft des Leistungsempfängers 19 %" } },
];

DE.returnForm = DE_USTVA;

const RATES: Record<string, { cur: string; rates: number[] }> = {
  BE: { cur: "EUR", rates: [21, 12, 6, 0] }, BG: { cur: "EUR", rates: [20, 9, 0] }, CH: { cur: "CHF", rates: [8.1, 3.8, 2.6, 0] },
  CY: { cur: "EUR", rates: [19, 9, 5, 0] }, CZ: { cur: "CZK", rates: [21, 12, 0] },
  DK: { cur: "DKK", rates: [25, 0] }, EE: { cur: "EUR", rates: [24, 9, 0] }, ES: { cur: "EUR", rates: [21, 10, 4, 0] },
  FI: { cur: "EUR", rates: [25.5, 14, 10, 0] }, FR: { cur: "EUR", rates: [20, 10, 5.5, 2.1] }, GR: { cur: "EUR", rates: [24, 13, 6, 0] },
  HR: { cur: "EUR", rates: [25, 13, 5, 0] }, HU: { cur: "HUF", rates: [27, 18, 5, 0] }, IE: { cur: "EUR", rates: [23, 13.5, 9, 0] },
  IT: { cur: "EUR", rates: [22, 10, 5, 4] }, LT: { cur: "EUR", rates: [21, 9, 5, 0] }, LU: { cur: "EUR", rates: [17, 14, 8, 3] },
  LV: { cur: "EUR", rates: [21, 12, 5, 0] }, MT: { cur: "EUR", rates: [18, 12, 7, 5] }, NL: { cur: "EUR", rates: [21, 9, 0] },
  PL: { cur: "PLN", rates: [23, 8, 5, 0] }, PT: { cur: "EUR", rates: [23, 13, 6, 0] }, RO: { cur: "RON", rates: [21, 11, 0] },
  SE: { cur: "SEK", rates: [25, 12, 6, 0] }, SI: { cur: "EUR", rates: [22, 9.5, 5, 0] }, SK: { cur: "EUR", rates: [23, 19, 5, 0] },
};

const EC_RATES = "https://taxation-customs.ec.europa.eu/taxation/vat/vat-directive/vat-rates_en";

export const SEED_PACKS: readonly SeedPack[] = [
  AT,
  DE,
  ...Object.entries(RATES).map(([country, { cur, rates }]): SeedPack => ({
    country, currency: cur, checkedOn: "2026-12-05",
    values: {
      vat_rates: {
        value: rates.map((rate) => ({ rate })),
        source: country === "CH" ? "https://www.estv.admin.ch/estv/de/home/mehrwertsteuer/mwst-steuersaetze.html" : EC_RATES,
        note: { en: "Rates only — the rest of this country's rules are not filled in yet.", ru: "Пока только ставки — остальные правила страны ещё не заполнены." },
      },
    },
  })),
];
