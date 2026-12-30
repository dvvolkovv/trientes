/**
 * Выгрузка журнала проводок в формате DATEV (слайс JZ) — первый формат под конкретную
 * программу, для Германии и Австрии.
 *
 * Формат — «DATEV-Format» версии 700, категория 21 «Buchungsstapel» (пакет проводок):
 * строка заголовка с реквизитами консультанта и клиента, строка имён столбцов, дальше по
 * строке на проводку. Точка с запятой, десятичная запятая, кодировка Windows-1252, концы
 * строк CRLF — так этот файл читает импорт DATEV и программы, умеющие его формат.
 *
 * Три решения, которые нельзя трогать:
 * - **план счетов называет консультант, а не мы.** Наш план — десять счетов, у DATEV их
 *   тысячи и они разные (SKR03, SKR04, свой). Подсказки — только счета, в номере которых
 *   мы уверены; остальные поля пусты, и выгрузка не идёт, пока счёт, по которому есть
 *   проводка, не назван (правило JU: код по памяти — наше утверждение о чужом стандарте);
 * - **выручка идёт на счёт без автоматики налога.** Налог у нас выделен своей проводкой
 *   (DR), и счёт выручки с автоматическим расчётом НДС (8400 в SKR03) посчитал бы его
 *   второй раз — поэтому подсказка 8200/4200, а BU-ключ не ставится вовсе;
 * - **в файл идут только проводки в евро.** Клиент DATEV ведётся в евро; пересчёт по
 *   нашему курсу был бы нашим вычислением, выданным за факт (CK, CL, EI). Прочие проводки
 *   названы числом, а не выброшены молча (правило BK).
 */
import { LEDGER_ACCOUNTS, type LedgerAccount, type LedgerDocKind } from "@/lib/accounting/accounts";
import type { JournalSummary } from "@/lib/accounting/journal";
import { zonedDayKey } from "@/lib/reports/period";

export const DATEV_CHARTS = ["SKR03", "SKR04", "OWN"] as const;
export type DatevChart = (typeof DATEV_CHARTS)[number];

export type DatevSettings = {
  chart: DatevChart;
  /** Номер консультанта DATEV (Beraternummer), 1001…9999999. */
  advisor: number;
  /** Номер клиента у консультанта (Mandantennummer), 1…99999. */
  client: number;
  /** Месяц начала хозяйственного года, 1…12. */
  fiscalStartMonth: number;
  /** Наш счёт → номер счёта у клиента. Не названный — пусто. */
  accounts: Partial<Record<LedgerAccount, string>>;
};

/**
 * Подсказки по двум стандартным планам. Только те счета, в номере которых нет сомнения;
 * криптоактивы, недостачи и подарочные сертификаты у каждого клиента свои — их называет
 * консультант. Это подсказка, а не подстановка: сохраняются числа из формы.
 */
export const DATEV_CHART_HINTS: Record<Exclude<DatevChart, "OWN">, Partial<Record<LedgerAccount, string>>> = {
  SKR03: {
    receivable: "1400",
    revenue: "8200",
    taxPayable: "1776",
    inventory: "3980",
    cogs: "3200",
    payable: "1600",
    cash: "1000",
  },
  SKR04: {
    receivable: "1200",
    revenue: "4200",
    taxPayable: "3806",
    inventory: "1140",
    cogs: "5200",
    payable: "3300",
    cash: "1600",
  },
};

export type DatevSettingsReason =
  | "chart_invalid"
  | "advisor_invalid"
  | "client_invalid"
  | "fiscal_invalid"
  | "account_invalid"
  | "account_length";

/** Разбор формы. Пустой номер счёта — «не назван», а не ноль (правило BD). */
export function parseDatevSettings(input: {
  chart: unknown;
  advisor: unknown;
  client: unknown;
  fiscalStartMonth: unknown;
  accounts: unknown;
}): { ok: true; value: DatevSettings } | { ok: false; reason: DatevSettingsReason; account?: LedgerAccount } {
  const chart = String(input.chart ?? "");
  if (!(DATEV_CHARTS as readonly string[]).includes(chart)) return { ok: false, reason: "chart_invalid" };

  const advisor = intOf(input.advisor);
  if (advisor === null || advisor < 1001 || advisor > 9_999_999) return { ok: false, reason: "advisor_invalid" };
  const client = intOf(input.client);
  if (client === null || client < 1 || client > 99_999) return { ok: false, reason: "client_invalid" };
  const fiscalStartMonth = intOf(input.fiscalStartMonth ?? 1);
  if (fiscalStartMonth === null || fiscalStartMonth < 1 || fiscalStartMonth > 12) {
    return { ok: false, reason: "fiscal_invalid" };
  }

  const raw = (input.accounts && typeof input.accounts === "object" ? input.accounts : {}) as Record<string, unknown>;
  const accounts: Partial<Record<LedgerAccount, string>> = {};
  for (const key of LEDGER_ACCOUNTS) {
    const value = String(raw[key] ?? "").replace(/\s+/g, "");
    if (value === "") continue;
    // Счёт DATEV — от четырёх до восьми цифр (длина счёта — свойство клиента).
    if (!/^\d{4,8}$/.test(value)) return { ok: false, reason: "account_invalid", account: key };
    accounts[key] = value;
  }
  // Длина счёта у клиента одна (Sachkontenlänge в заголовке): разные длины в одном файле
  // импорт прочитал бы как разные счета.
  const lengths = new Set(Object.values(accounts).map((a) => a.length));
  if (lengths.size > 1) return { ok: false, reason: "account_length" };

  return { ok: true, value: { chart: chart as DatevChart, advisor, client, fiscalStartMonth, accounts } };
}

/** Чтение из базы: негодная запись — «настроек нет», а не половина настроек. */
export function readDatevSettings(raw: unknown): DatevSettings | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const parsed = parseDatevSettings({
    chart: r.chart,
    advisor: r.advisor,
    client: r.client,
    fiscalStartMonth: r.fiscalStartMonth,
    accounts: r.accounts,
  });
  return parsed.ok ? parsed.value : null;
}

function intOf(v: unknown): number | null {
  const s = String(v ?? "").trim();
  if (!/^\d{1,9}$/.test(s)) return null;
  return Number(s);
}

export type DatevBlock =
  | { reason: "settings_missing" }
  | { reason: "currency_not_eur" }
  | { reason: "accounts_missing"; accounts: LedgerAccount[] }
  | { reason: "crosses_fiscal_year" }
  | { reason: "nothing_to_export" };

/** Счета, по которым в периоде есть проводка в евро. */
export function usedAccounts(journal: JournalSummary): LedgerAccount[] {
  const used = new Set<LedgerAccount>();
  for (const doc of journal.docs) {
    for (const p of doc.postings) {
      if (p.currency !== "EUR") continue;
      used.add(p.debit);
      used.add(p.credit);
    }
  }
  return LEDGER_ACCOUNTS.filter((a) => used.has(a));
}

/** Начало хозяйственного года, в котором лежит день `day` (YYYY-MM-DD). */
export function fiscalYearStart(day: string, startMonth: number): string {
  const [y, m] = day.split("-").map(Number);
  const year = m >= startMonth ? y : y - 1;
  return `${year}-${String(startMonth).padStart(2, "0")}-01`;
}

/**
 * Можно ли выгружать. Одно правило на экран и на маршрут: кнопка, которую маршрут
 * отвергнет, — обманка (правило BI), поэтому экран говорит причину до нажатия.
 */
export function datevBlock(input: {
  settings: DatevSettings | null;
  accountingCurrency: string | null;
  journal: JournalSummary;
  fromDay: string;
  toDay: string;
}): DatevBlock | null {
  if (!input.settings) return { reason: "settings_missing" };
  if (input.accountingCurrency !== "EUR") return { reason: "currency_not_eur" };
  // Пакет DATEV лежит в одном хозяйственном году — так устроен его импорт.
  const start = input.settings.fiscalStartMonth;
  if (fiscalYearStart(input.fromDay, start) !== fiscalYearStart(input.toDay, start)) {
    return { reason: "crosses_fiscal_year" };
  }
  const used = usedAccounts(input.journal);
  if (used.length === 0) return { reason: "nothing_to_export" };
  const missing = used.filter((a) => !input.settings?.accounts[a]);
  if (missing.length > 0) return { reason: "accounts_missing", accounts: missing };
  return null;
}

/** Имена столбцов пакета проводок, версия 700. Порядок — часть формата. */
export const DATEV_COLUMNS: readonly string[] = [
  "Umsatz (ohne Soll/Haben-Kz)",
  "Soll/Haben-Kennzeichen",
  "WKZ Umsatz",
  "Kurs",
  "Basis-Umsatz",
  "WKZ Basis-Umsatz",
  "Konto",
  "Gegenkonto (ohne BU-Schlüssel)",
  "BU-Schlüssel",
  "Belegdatum",
  "Belegfeld 1",
  "Belegfeld 2",
  "Skonto",
  "Buchungstext",
  "Postensperre",
  "Diverse Adressnummer",
  "Geschäftspartnerbank",
  "Sachverhalt",
  "Zinssperre",
  "Beleglink",
  ...Array.from({ length: 8 }, (_, i) => [`Beleginfo - Art ${i + 1}`, `Beleginfo - Inhalt ${i + 1}`]).flat(),
  "KOST1 - Kostenstelle",
  "KOST2 - Kostenstelle",
  "Kost-Menge",
  "EU-Land u. UStID (Bestimmung)",
  "EU-Steuersatz (Bestimmung)",
  "Abw. Versteuerungsart",
  "Sachverhalt L+L",
  "Funktionsergänzung L+L",
  "BU 49 Hauptfunktionstyp",
  "BU 49 Hauptfunktionsnummer",
  "BU 49 Funktionsergänzung",
  ...Array.from({ length: 20 }, (_, i) => [`Zusatzinformation - Art ${i + 1}`, `Zusatzinformation- Inhalt ${i + 1}`]).flat(),
  "Stück",
  "Gewicht",
  "Zahlweise",
  "Forderungsart",
  "Veranlagungsjahr",
  "Zugeordnete Fälligkeit",
  "Skontotyp",
  "Auftragsnummer",
  "Buchungstyp",
  "USt-Schlüssel (Anzahlungen)",
  "EU-Mitgliedstaat (Anzahlungen)",
  "Sachverhalt L+L (Anzahlungen)",
  "EU-Steuersatz (Anzahlungen)",
  "Erlöskonto (Anzahlungen)",
  "Herkunft-Kz",
  "Buchungs GUID",
  "KOST-Datum",
  "SEPA-Mandatsreferenz",
  "Skontosperre",
  "Gesellschaftername",
  "Beteiligtennummer",
  "Identifikationsnummer",
  "Zeichnernummer",
  "Postensperre bis",
  "Bezeichnung SoBil-Sachverhalt",
  "Kennzeichen SoBil-Buchung",
  "Festschreibung",
  "Leistungsdatum",
  "Datum Zuord. Steuerperiode",
  "Fälligkeit",
  "Generalumkehr (GU)",
  "Steuersatz",
  "Land",
  "Abrechnungsreferenz",
  "BVV-Position",
  "EU-Mitgliedstaat u. UStID (Ursprung)",
  "EU-Steuersatz (Ursprung)",
  "Abw. Skontokonto",
];

/**
 * Слова вида документа в тексте проводки. Это слова формата, а не экрана: файл читает
 * немецкоязычная программа, как CSV журнала читается с английскими заголовками (HJ).
 */
const DOC_TEXT: Record<LedgerDocKind, string> = {
  SALE: "Verkauf",
  SALE_CANCEL: "Storno Verkauf",
  STOCK_IN: "Wareneingang",
  STOCK_OUT: "Warenausgang",
  STOCK_ADJUST: "Bestandskorrektur",
  STOCK_TRANSFER: "Umlagerung",
  CRYPTO_RECEIPT: "Krypto Eingang",
  CRYPTO_CONVERSION: "Krypto Umtausch",
  CRYPTO_WITHDRAWAL: "Krypto Auszahlung",
  CERT_ISSUE: "Gutschein Ausgabe",
  CERT_CANCEL: "Gutschein Storno",
  WRITE_OFF: "Abschreibung Ware",
  WRITE_OFF_RETURN: "Abschreibung Rueckgabe",
};

const DOC_PREFIX: Record<LedgerDocKind, string> = {
  SALE: "VK",
  SALE_CANCEL: "SV",
  STOCK_IN: "WE",
  STOCK_OUT: "WA",
  STOCK_ADJUST: "BK",
  STOCK_TRANSFER: "UL",
  CRYPTO_RECEIPT: "KE",
  CRYPTO_CONVERSION: "KU",
  CRYPTO_WITHDRAWAL: "KA",
  CERT_ISSUE: "GA",
  CERT_CANCEL: "GS",
  WRITE_OFF: "AB",
  WRITE_OFF_RETURN: "AR",
};

/** Номер документа в «Belegfeld 1»: DATEV принимает буквы, цифры и `$&%*+-/`, до 36 знаков. */
export function datevDocField(kind: LedgerDocKind, number: string): string {
  const clean = number.replace(/[^A-Za-z0-9$&%*+\-/]/g, "");
  return `${DOC_PREFIX[kind]}${clean}`.slice(0, 36);
}

/** Сумма: две цифры после запятой, без разделителя тысяч. */
export function datevAmount(value: number): string {
  return Math.abs(value).toFixed(2).replace(".", ",");
}

function text(value: string, max: number): string {
  const flat = value.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
  return `"${flat.replace(/"/g, '""')}"`;
}

export type DatevFile = { body: string; lines: number; skippedOtherCurrency: number };

/**
 * Сборка файла. Документ без проводок в пакет не идёт: у DATEV нет строки «факт без
 * суммы» — такие документы названы на экране бухгалтерии и в CSV журнала (HJ).
 */
export function buildDatev(input: {
  journal: JournalSummary;
  settings: DatevSettings;
  tz: string;
  fromDay: string;
  toDay: string;
  now: Date;
  companyName: string;
}): DatevFile {
  const { settings, tz } = input;
  const length = Object.values(settings.accounts)[0]?.length ?? 4;
  const stamp = input.now
    .toISOString()
    .replace(/[-:TZ.]/g, "")
    .slice(0, 17);
  const ymd = (day: string) => day.replace(/-/g, "");

  const header = [
    '"EXTF"',
    "700",
    "21",
    '"Buchungsstapel"',
    "13",
    stamp,
    "",
    '"RE"',
    '"Trientes"',
    '""',
    String(settings.advisor),
    String(settings.client),
    ymd(fiscalYearStart(input.fromDay, settings.fiscalStartMonth)),
    String(length),
    ymd(input.fromDay),
    ymd(input.toDay),
    text(`Trientes ${cp1252Only(input.companyName)}`.trim(), 30),
    '""',
    "1",
    "0",
    "0",
    '"EUR"',
    "",
    '""',
    "",
    "",
    settings.chart === "OWN" ? '""' : `"${settings.chart.slice(3)}"`,
    "",
    "",
    '""',
    '""',
  ].join(";");

  const lines: string[] = [header, DATEV_COLUMNS.map((c) => `"${c}"`).join(";")];
  let skipped = 0;
  let count = 0;
  const docs = [...input.journal.docs].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
  for (const doc of docs) {
    const day = zonedDayKey(doc.at, tz);
    const [, mm, dd] = day.split("-");
    const label = [DOC_TEXT[doc.kind], doc.number.replace("№", "Nr."), doc.ref.productName].filter(Boolean).join(" ");
    for (const p of doc.postings) {
      if (p.currency !== "EUR") {
        skipped += 1;
        continue;
      }
      const row = new Array<string>(DATEV_COLUMNS.length).fill("");
      row[0] = datevAmount(p.amount);
      row[1] = p.amount >= 0 ? '"S"' : '"H"';
      row[2] = '"EUR"';
      row[6] = settings.accounts[p.debit] ?? "";
      row[7] = settings.accounts[p.credit] ?? "";
      row[9] = `${dd}${mm}`;
      row[10] = text(datevDocField(doc.kind, doc.number), 36);
      row[13] = text(label, 60);
      lines.push(row.join(";"));
      count += 1;
    }
  }
  return { body: `${lines.join("\r\n")}\r\n`, lines: count, skippedOtherCurrency: skipped };
}

/** Имя в заголовке — без знаков вне Windows-1252: «?????» в описании пакета хуже пустоты. */
function cp1252Only(value: string): string {
  return Array.from(value)
    .filter((ch) => {
      const c = ch.codePointAt(0) ?? 0;
      return c < 0x80 || (c >= 0xa0 && c <= 0xff) || c in CP1252_EXTRA;
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/** Знаки Windows-1252 между 0x80 и 0x9F; остальное совпадает с Latin-1. */
const CP1252_EXTRA: Record<number, number> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
  0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91,
  0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98,
  0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
};

/**
 * Кодировка Windows-1252. Знак, которого в ней нет (кириллица в названии товара), идёт
 * вопросом: подставить транслитерацию значило бы переписать слова продавца за него.
 */
export function encodeCp1252(value: string): Uint8Array {
  const out = new Uint8Array(value.length);
  let n = 0;
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0x3f;
    if (code < 0x80 || (code >= 0xa0 && code <= 0xff)) out[n++] = code;
    else out[n++] = CP1252_EXTRA[code] ?? 0x3f;
  }
  return out.slice(0, n);
}

export function datevFileName(companyName: string, fromDay: string, toDay: string): string {
  const slug =
    companyName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "company";
  return `EXTF_Buchungsstapel_trientes-${slug}_${fromDay}_${toDay}.csv`;
}
