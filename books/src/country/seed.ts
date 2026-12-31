import type { PackValues } from "./params.js";

// Посев страновых пакетов (слайс KM). Это наши подсказки, собранные из официальных
// источников, — не закон: пакет «не проверен», пока его не подписал консультант страны.
// Повторный посев не затирает того, что поправили руками (см. seedPacks).

export type SeedPack = { country: string; currency: string; checkedOn: string; values: PackValues };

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
    vat_monthly_threshold: { value: "100000", source: RIS(USTG, "21") },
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
    retention_years: { value: 7, source: RIS(BAO, "132") },
    saft_variant: {
      value: "SAF-T AT on request of the tax audit",
      note: { en: "Not checked against the BMF format yet.", ru: "С форматом BMF ещё не сверено." },
    },
    chart_standard: { value: "Einheitskontenrahmen (EKR), classes 0–9" },
    rates_source: { value: "ECB euro foreign exchange reference rates", source: "https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html" },
  },
};

// Остальные страны пока несут только ставки налога (копия реестра сайта
// `src/lib/tax/vat.ts`, сверено 05.12.2026). Дальше — по стране за раз, как Австрия.
const RATES: Record<string, { cur: string; rates: number[] }> = {
  BE: { cur: "EUR", rates: [21, 12, 6, 0] }, BG: { cur: "EUR", rates: [20, 9, 0] }, CH: { cur: "CHF", rates: [8.1, 3.8, 2.6, 0] },
  CY: { cur: "EUR", rates: [19, 9, 5, 0] }, CZ: { cur: "CZK", rates: [21, 12, 0] }, DE: { cur: "EUR", rates: [19, 7, 0] },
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
