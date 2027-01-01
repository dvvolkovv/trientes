import { Dec } from "./money.js";

// Выгрузки журнала в чужие программы (слайс KR): DATEV, Xero, QuickBooks Online, SAF-T.
// Переехали из кабинета предприятия на Trientes (JZ, KA, KB), и правила взяты оттуда:
// - **план счетов называет бухгалтер, а не мы.** У DATEV, Xero и QuickBooks свои планы;
//   наш счёт без названного у них номера в файл не идёт, и экран перечисляет такие счета
//   до нажатия (одно правило `formatBlock` на экран и на маршрут);
// - **налог у нас своей проводкой**, поэтому у DATEV счёт выручки — без автоматики НДС, а у
//   Xero ставка «без налога», названная так, как она названа в организации;
// - **SAF-T несёт наш собственный план** — это файл для налоговой проверки книги, а не
//   импорт, поэтому соответствий у него нет.
// Отличие от Trientes: проводка здесь бывает в несколько строк. Xero, QuickBooks и SAF-T
// принимают многострочную проводку как есть, а у DATEV строка — пара «счёт — встречный
// счёт», и проводка делится на пары ровно по своим суммам (`pairLines`), без пропорций.
// Все суммы — оценка в валюте учёта: она у проводки всегда есть, пересчёта нет.

export type ExpAccountType = "ASSET" | "LIABILITY" | "EQUITY" | "INCOME" | "EXPENSE";
export type ExpLine = { code: string; name: string; type: ExpAccountType; side: "D" | "C"; base: Dec; memo: string | null };
export type ExpEntry = { number: number; date: string; memo: string | null; isReversal: boolean; lines: ExpLine[] };

export const TARGETS = ["datev", "xero", "quickbooks"] as const;
export type Target = (typeof TARGETS)[number];
export const isTarget = (v: unknown): v is Target => typeof v === "string" && (TARGETS as readonly string[]).includes(v);

export const DATEV_CHARTS = ["SKR03", "SKR04", "OWN"] as const;
export type DatevChart = (typeof DATEV_CHARTS)[number];
export const DATE_FORMATS = ["DMY", "MDY"] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

export type DatevSettings = { chart: DatevChart; advisor: number; client: number; fiscalStartMonth: number; accounts: Record<string, string> };
export type XeroSettings = { dateFormat: DateFormat; taxRate: string; accounts: Record<string, string> };
export type QbSettings = { dateFormat: DateFormat; accounts: Record<string, string> };
export type ExportSettings = { datev?: DatevSettings; xero?: XeroSettings; quickbooks?: QbSettings };

/**
 * Подсказки двух стандартных планов DATEV — только счета, в номере которых нет сомнения,
 * и только по ключу нашего плана (`systemKey`). Подсказка заполняет пустые поля формы, а не
 * подставляется при выгрузке.
 */
export const DATEV_HINTS: Record<"SKR03" | "SKR04", Record<string, string>> = {
  SKR03: { receivables: "1400", sales: "8200", vat_output: "1776", vat_input: "1576", inventory: "3980", cogs: "3200", payables: "1600" },
  SKR04: { receivables: "1200", sales: "4200", vat_output: "3806", vat_input: "1406", inventory: "1140", cogs: "5200", payables: "3300" },
};

export type SettingsReason =
  | "chart_invalid" | "advisor_invalid" | "client_invalid" | "fiscal_invalid"
  | "date_format_invalid" | "tax_rate_invalid" | "account_invalid" | "account_length";

const flat = (v: unknown) => String(v ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
const intOf = (v: unknown): number | null => { const s = String(v ?? "").trim(); return /^\d{1,9}$/.test(s) ? Number(s) : null; };

/** Разбор формы одной цели. Пустой номер счёта — «не назван», а не пустая строка в файле. */
export function parseSettings(target: Target, input: Record<string, unknown>, knownCodes: ReadonlySet<string>):
  | { ok: true; value: DatevSettings | XeroSettings | QbSettings }
  | { ok: false; reason: SettingsReason; account?: string } {
  const raw = (input.accounts && typeof input.accounts === "object" ? input.accounts : {}) as Record<string, unknown>;
  const accounts: Record<string, string> = {};
  for (const [code, v] of Object.entries(raw)) {
    if (!knownCodes.has(code)) continue;
    const value = target === "datev" ? String(v ?? "").replace(/\s+/g, "") : flat(v);
    if (value === "") continue;
    const ok = target === "datev" ? /^\d{4,8}$/.test(value)
      : target === "xero" ? /^[A-Za-z0-9.\-_]{1,10}$/.test(value)
      : value.length <= 100 && !/[\u0000-\u001f]/.test(value);
    if (!ok) return { ok: false, reason: "account_invalid", account: code };
    accounts[code] = value;
  }
  if (target === "datev") {
    const chart = String(input.chart ?? "");
    if (!(DATEV_CHARTS as readonly string[]).includes(chart)) return { ok: false, reason: "chart_invalid" };
    const advisor = intOf(input.advisor);
    if (advisor === null || advisor < 1001 || advisor > 9_999_999) return { ok: false, reason: "advisor_invalid" };
    const client = intOf(input.client);
    if (client === null || client < 1 || client > 99_999) return { ok: false, reason: "client_invalid" };
    const fiscalStartMonth = intOf(input.fiscalStartMonth ?? 1);
    if (fiscalStartMonth === null || fiscalStartMonth < 1 || fiscalStartMonth > 12) return { ok: false, reason: "fiscal_invalid" };
    // Длина счёта у клиента одна (Sachkontenlänge): разные длины импорт прочёл бы как разные счета.
    if (new Set(Object.values(accounts).map((a) => a.length)).size > 1) return { ok: false, reason: "account_length" };
    return { ok: true, value: { chart: chart as DatevChart, advisor, client, fiscalStartMonth, accounts } };
  }
  const dateFormat = String(input.dateFormat ?? "");
  if (!(DATE_FORMATS as readonly string[]).includes(dateFormat)) return { ok: false, reason: "date_format_invalid" };
  if (target === "xero") {
    const taxRate = flat(input.taxRate);
    if (!taxRate || taxRate.length > 50 || /[,"]/.test(taxRate)) return { ok: false, reason: "tax_rate_invalid" };
    return { ok: true, value: { dateFormat: dateFormat as DateFormat, taxRate, accounts } };
  }
  return { ok: true, value: { dateFormat: dateFormat as DateFormat, accounts } };
}

/** Чтение из базы: негодная запись цели — «настроек нет», а не половина настроек. */
export function readSettings(raw: unknown): ExportSettings {
  const out: ExportSettings = {};
  if (!raw || typeof raw !== "object") return out;
  for (const target of TARGETS) {
    const r = (raw as Record<string, unknown>)[target];
    if (!r || typeof r !== "object") continue;
    const accounts = (r as Record<string, unknown>).accounts;
    const codes = new Set(accounts && typeof accounts === "object" ? Object.keys(accounts) : []);
    const p = parseSettings(target, r as Record<string, unknown>, codes);
    if (p.ok) (out as Record<string, unknown>)[target] = p.value;
  }
  return out;
}

/** Счета, по которым в периоде есть строки, — в порядке кода. */
export function usedCodes(entries: readonly ExpEntry[]): string[] {
  const s = new Set<string>();
  for (const e of entries) for (const l of e.lines) if (!l.base.isZero()) s.add(l.code);
  return [...s].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

export function fiscalYearStart(day: string, startMonth: number): string {
  const [y, m] = day.split("-").map(Number);
  return `${m >= startMonth ? y : y - 1}-${String(startMonth).padStart(2, "0")}-01`;
}

export type FormatBlock =
  | { reason: "settings_missing" | "currency_missing" | "currency_not_eur" | "crosses_fiscal_year" | "nothing_to_export" | "country_missing" | "registration_missing" }
  | { reason: "accounts_missing"; accounts: string[] };

/** Можно ли выгружать — одно правило на экран и на маршрут (кнопка-обманка хуже отказа). */
export function formatBlock(target: Target, input: { settings: ExportSettings; baseCurrency: string | null; entries: readonly ExpEntry[]; from: string; to: string }): FormatBlock | null {
  const set = input.settings[target];
  if (!set) return { reason: "settings_missing" };
  if (!input.baseCurrency) return { reason: "currency_missing" };
  if (target === "datev") {
    if (input.baseCurrency !== "EUR") return { reason: "currency_not_eur" };
    const fm = (set as DatevSettings).fiscalStartMonth;
    if (fiscalYearStart(input.from, fm) !== fiscalYearStart(input.to, fm)) return { reason: "crosses_fiscal_year" };
  }
  const used = usedCodes(input.entries);
  if (used.length === 0) return { reason: "nothing_to_export" };
  const missing = used.filter((c) => !set.accounts[c]);
  return missing.length ? { reason: "accounts_missing", accounts: missing } : null;
}

/** Нормальная сторона строки: отрицательная оценка — та же сумма на другой стороне. */
function norm(l: ExpLine): { code: string; side: "D" | "C"; amt: Dec } {
  return l.base.isNegative() ? { code: l.code, side: l.side === "D" ? "C" : "D", amt: l.base.neg() } : { code: l.code, side: l.side, amt: l.base };
}

/**
 * Деление проводки на пары «дебет — кредит»: очередь дебетов против очереди кредитов,
 * каждый шаг берёт меньшую из двух сумм. Проводка сходится в валюте учёта, поэтому очереди
 * кончаются вместе и пары складываются обратно в ту же проводку — без пропорций.
 */
export function pairLines(lines: readonly ExpLine[]): { debit: string; credit: string; amount: Dec }[] {
  const d = lines.map(norm).filter((l) => l.side === "D" && !l.amt.isZero()).map((l) => ({ ...l }));
  const c = lines.map(norm).filter((l) => l.side === "C" && !l.amt.isZero()).map((l) => ({ ...l }));
  const out: { debit: string; credit: string; amount: Dec }[] = [];
  let i = 0, j = 0;
  while (i < d.length && j < c.length) {
    const take = Dec.min(d[i].amt, c[j].amt);
    out.push({ debit: d[i].code, credit: c[j].code, amount: take });
    d[i].amt = d[i].amt.minus(take);
    c[j].amt = c[j].amt.minus(take);
    if (d[i].amt.isZero()) i += 1;
    if (c[j].amt.isZero()) j += 1;
  }
  return out;
}

const money2 = (d: Dec) => d.toFixed(2);

// ── DATEV ─────────────────────────────────────────────────────────────────

/** Имена столбцов пакета проводок DATEV, версия 700 (порядок — часть формата). */
export const DATEV_COLUMNS: readonly string[] = [
  "Umsatz (ohne Soll/Haben-Kz)", "Soll/Haben-Kennzeichen", "WKZ Umsatz", "Kurs", "Basis-Umsatz", "WKZ Basis-Umsatz",
  "Konto", "Gegenkonto (ohne BU-Schlüssel)", "BU-Schlüssel", "Belegdatum", "Belegfeld 1", "Belegfeld 2", "Skonto",
  "Buchungstext", "Postensperre", "Diverse Adressnummer", "Geschäftspartnerbank", "Sachverhalt", "Zinssperre", "Beleglink",
  ...Array.from({ length: 8 }, (_, i) => [`Beleginfo - Art ${i + 1}`, `Beleginfo - Inhalt ${i + 1}`]).flat(),
  "KOST1 - Kostenstelle", "KOST2 - Kostenstelle", "Kost-Menge", "EU-Land u. UStID (Bestimmung)", "EU-Steuersatz (Bestimmung)",
  "Abw. Versteuerungsart", "Sachverhalt L+L", "Funktionsergänzung L+L", "BU 49 Hauptfunktionstyp", "BU 49 Hauptfunktionsnummer",
  "BU 49 Funktionsergänzung",
  ...Array.from({ length: 20 }, (_, i) => [`Zusatzinformation - Art ${i + 1}`, `Zusatzinformation- Inhalt ${i + 1}`]).flat(),
  "Stück", "Gewicht", "Zahlweise", "Forderungsart", "Veranlagungsjahr", "Zugeordnete Fälligkeit", "Skontotyp", "Auftragsnummer",
  "Buchungstyp", "USt-Schlüssel (Anzahlungen)", "EU-Mitgliedstaat (Anzahlungen)", "Sachverhalt L+L (Anzahlungen)",
  "EU-Steuersatz (Anzahlungen)", "Erlöskonto (Anzahlungen)", "Herkunft-Kz", "Buchungs GUID", "KOST-Datum", "SEPA-Mandatsreferenz",
  "Skontosperre", "Gesellschaftername", "Beteiligtennummer", "Identifikationsnummer", "Zeichnernummer", "Postensperre bis",
  "Bezeichnung SoBil-Sachverhalt", "Kennzeichen SoBil-Buchung", "Festschreibung", "Leistungsdatum", "Datum Zuord. Steuerperiode",
  "Fälligkeit", "Generalumkehr (GU)", "Steuersatz", "Land", "Abrechnungsreferenz", "BVV-Position",
  "EU-Mitgliedstaat u. UStID (Ursprung)", "EU-Steuersatz (Ursprung)", "Abw. Skontokonto",
];

/** Знаки Windows-1252 между 0x80 и 0x9F; остальное совпадает с Latin-1. */
const CP1252_EXTRA: Record<number, number> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
  0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91,
  0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98,
  0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
};
const inCp1252 = (ch: string) => { const c = ch.codePointAt(0) ?? 0; return c < 0x80 || (c >= 0xa0 && c <= 0xff) || c in CP1252_EXTRA; };

export function encodeCp1252(value: string): Buffer {
  const out: number[] = [];
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0x3f;
    out.push(code < 0x80 || (code >= 0xa0 && code <= 0xff) ? code : CP1252_EXTRA[code] ?? 0x3f);
  }
  return Buffer.from(out);
}

/** Текст поля: только знаки Windows-1252. Вопросительные знаки вместо кириллицы хуже замены. */
function cpText(value: string | null, max: number, fallback: string): string {
  const kept = Array.from(value ?? "").filter(inCp1252).join("").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  const v = (kept.length >= 3 ? kept : fallback).slice(0, max);
  return `"${v.replace(/"/g, '""')}"`;
}

export function buildDatev(input: { entries: readonly ExpEntry[]; settings: DatevSettings; from: string; to: string; now: Date; tenantName: string }): { body: string; lines: number } {
  const s = input.settings;
  const length = Object.values(s.accounts)[0]?.length ?? 4;
  const ymd = (d: string) => d.replace(/-/g, "");
  const stamp = input.now.toISOString().replace(/[-:TZ.]/g, "").slice(0, 17);
  const header = [
    '"EXTF"', "700", "21", '"Buchungsstapel"', "13", stamp, "", '"RE"', '"Trientes Books"', '""',
    String(s.advisor), String(s.client), ymd(fiscalYearStart(input.from, s.fiscalStartMonth)), String(length),
    ymd(input.from), ymd(input.to), cpText(`Trientes Books ${input.tenantName}`, 30, "Trientes Books"), '""', "1", "0", "0", '"EUR"',
    "", '""', "", "", s.chart === "OWN" ? '""' : `"${s.chart.slice(3)}"`, "", "", '""', '""',
  ].join(";");
  const rows = [header, DATEV_COLUMNS.map((c) => `"${c}"`).join(";")];
  let count = 0;
  for (const e of input.entries) {
    const [, mm, dd] = e.date.split("-");
    for (const p of pairLines(e.lines)) {
      const r = new Array<string>(DATEV_COLUMNS.length).fill("");
      r[0] = money2(p.amount).replace(".", ",");
      r[1] = '"S"';
      r[2] = '"EUR"';
      r[6] = s.accounts[p.debit] ?? "";
      r[7] = s.accounts[p.credit] ?? "";
      r[9] = `${dd}${mm}`;
      r[10] = `"TB${e.number}"`;
      r[13] = cpText(e.memo, 60, `Buchung ${e.number}`);
      rows.push(r.join(";"));
      count += 1;
    }
  }
  return { body: `${rows.join("\r\n")}\r\n`, lines: count };
}

// ── Xero и QuickBooks Online ──────────────────────────────────────────────

export function formatDay(day: string, f: DateFormat): string {
  const [y, m, d] = day.split("-");
  return f === "DMY" ? `${d}/${m}/${y}` : `${m}/${d}/${y}`;
}

function csvCell(v: string): string {
  let s = v;
  if (/^[=+@\t\r]/.test(s) || (/^-/.test(s) && !/^-\d+(\.\d+)?$/.test(s))) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const csvRows = (rows: string[][]) => rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

const narrationOf = (e: ExpEntry) => (e.memo?.trim() || `Entry ${e.number}`).replace(/\s+/g, " ").slice(0, 250);

/**
 * Xero «Import manual journals» и QuickBooks «Import journal entries»: проводка — одна ручная
 * проводка программы, строка — строка. У Xero дебет плюсом, кредит минусом; у QuickBooks —
 * два столбца без знака. Без BOM: файл читает импорт программы, а не таблица человека.
 */
export function buildLedgerCsv(target: "xero" | "quickbooks", input: { entries: readonly ExpEntry[]; settings: XeroSettings | QbSettings }): { body: string; journals: number; lines: number } {
  const s = input.settings;
  const rows: string[][] = [target === "xero"
    ? ["*Narration", "*Date", "Description", "*AccountCode", "*TaxRate", "*Amount", "TrackingName1", "TrackingOption1", "TrackingName2", "TrackingOption2"]
    : ["Journal No", "Journal Date", "Account", "Debits", "Credits", "Description"]];
  let journals = 0, lines = 0;
  for (const e of input.entries) {
    const ls = e.lines.map((x) => ({ ...norm(x), memo: x.memo })).filter((l) => !l.amt.isZero());
    if (!ls.length) continue;
    const day = formatDay(e.date, s.dateFormat);
    const narration = narrationOf(e);
    for (const l of ls) {
      const desc = l.memo?.replace(/\s+/g, " ").slice(0, 200) || narration;
      if (target === "xero") {
        rows.push([narration, day, desc, s.accounts[l.code] ?? "", (s as XeroSettings).taxRate, (l.side === "D" ? "" : "-") + money2(l.amt), "", "", "", ""]);
      } else {
        rows.push([`TB-${e.number}`, day, s.accounts[l.code] ?? "", l.side === "D" ? money2(l.amt) : "", l.side === "C" ? money2(l.amt) : "", desc]);
      }
      lines += 1;
    }
    journals += 1;
  }
  return { body: csvRows(rows), journals, lines };
}

// ── SAF-T ─────────────────────────────────────────────────────────────────

export type Requisites = { legalName: string | null; registrationNumber: string | null; taxNumber: string | null; street: string | null; city: string | null; postalCode: string | null };

export function saftBlock(input: { country: string | null; req: Requisites; baseCurrency: string | null; entries: readonly ExpEntry[] }): FormatBlock | null {
  if (!input.baseCurrency) return { reason: "currency_missing" };
  if (!input.country || !/^[A-Z]{2}$/.test(input.country)) return { reason: "country_missing" };
  if (!input.req.registrationNumber?.trim() && !input.req.taxNumber?.trim()) return { reason: "registration_missing" };
  if (usedCodes(input.entries).length === 0) return { reason: "nothing_to_export" };
  return null;
}

export function xmlText(v: string): string {
  return v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
const el = (name: string, v: string | number | null | undefined, ind: string) =>
  v === null || v === undefined || v === "" ? "" : `${ind}<${name}>${xmlText(String(v))}</${name}>\n`;

const SAFT_TYPE: Record<ExpAccountType, string> = { ASSET: "Asset", LIABILITY: "Liability", EQUITY: "Equity", INCOME: "Income", EXPENSE: "Expense" };

/**
 * Базовый OECD SAF-T 2.00, главная книга: план счетов — наш, проводка — транзакция, строка —
 * строка с неотрицательной суммой на своей стороне. Национальные варианты (SAF-T AT,
 * Норвегия 1.30, польский JPK) со своими схемами не сверялись — XSD у нас нет.
 */
export function buildSaft(input: { entries: readonly ExpEntry[]; tenantName: string; country: string; req: Requisites; baseCurrency: string; from: string; to: string; now: Date }): { body: string; transactions: number; lines: number } {
  const accounts = new Map<string, { name: string; type: ExpAccountType }>();
  let n = 0, tD = new Dec(0), tC = new Dec(0);
  const tx: string[] = [];
  for (const e of input.entries) {
    const body: string[] = [];
    for (const l of e.lines) {
      const x = norm(l);
      if (x.amt.isZero()) continue;
      accounts.set(l.code, { name: l.name, type: l.type });
      n += 1;
      if (x.side === "D") tD = tD.plus(x.amt); else tC = tC.plus(x.amt);
      const side = x.side === "D" ? "DebitAmount" : "CreditAmount";
      body.push(`        <Line>\n${el("RecordID", n, "          ")}${el("AccountID", l.code, "          ")}${el("Description", (l.memo || e.memo || l.name).slice(0, 256), "          ")}          <${side}>\n${el("Amount", x.amt.toFixed(2), "            ")}          </${side}>\n        </Line>\n`);
    }
    if (!body.length) continue;
    const [y, m] = e.date.split("-");
    tx.push(`      <Transaction>\n${el("TransactionID", `TB${e.number}`, "        ")}${el("Period", Number(m), "        ")}${el("PeriodYear", y, "        ")}${el("TransactionDate", e.date, "        ")}${el("Description", (e.memo || `Entry ${e.number}`).slice(0, 256), "        ")}${el("SystemEntryDate", e.date, "        ")}${el("GLPostingDate", e.date, "        ")}${body.join("")}      </Transaction>\n`);
  }
  const r = input.req;
  const regNo = r.registrationNumber?.trim() || r.taxNumber?.trim() || "";
  const codes = [...accounts.keys()].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const header = `  <Header>\n${el("AuditFileVersion", "2.00", "    ")}${el("AuditFileCountry", input.country, "    ")}${el("AuditFileDateCreated", input.now.toISOString().slice(0, 10), "    ")}${el("SoftwareCompanyName", "Trientes", "    ")}${el("SoftwareID", "Trientes Books", "    ")}${el("SoftwareVersion", "1", "    ")}    <Company>\n${el("RegistrationNumber", regNo, "      ")}${el("Name", r.legalName?.trim() || input.tenantName, "      ")}      <Address>\n${el("StreetName", r.street, "        ")}${el("City", r.city, "        ")}${el("PostalCode", r.postalCode, "        ")}${el("Country", input.country, "        ")}      </Address>\n${r.taxNumber?.trim() ? `      <TaxRegistration>\n${el("TaxRegistrationNumber", r.taxNumber.trim(), "        ")}      </TaxRegistration>\n` : ""}    </Company>\n${el("DefaultCurrencyCode", input.baseCurrency, "    ")}    <SelectionCriteria>\n${el("SelectionStartDate", input.from, "      ")}${el("SelectionEndDate", input.to, "      ")}    </SelectionCriteria>\n${el("TaxAccountingBasis", "A", "    ")}  </Header>\n`;
  const master = `  <MasterFiles>\n    <GeneralLedgerAccounts>\n${codes.map((c) => `      <Account>\n${el("AccountID", c, "        ")}${el("AccountDescription", accounts.get(c)!.name, "        ")}${el("AccountType", SAFT_TYPE[accounts.get(c)!.type], "        ")}      </Account>\n`).join("")}    </GeneralLedgerAccounts>\n  </MasterFiles>\n`;
  const gl = `  <GeneralLedgerEntries>\n${el("NumberOfEntries", tx.length, "    ")}${el("TotalDebit", tD.toFixed(2), "    ")}${el("TotalCredit", tC.toFixed(2), "    ")}    <Journal>\n${el("JournalID", "GL", "      ")}${el("Description", "Trientes Books general ledger", "      ")}${el("Type", "GL", "      ")}${tx.join("")}    </Journal>\n  </GeneralLedgerEntries>\n`;
  return {
    body: `<?xml version="1.0" encoding="UTF-8"?>\n<AuditFile xmlns="urn:OECD:StandardAuditFile-Taxation/2.00">\n${header}${master}${gl}</AuditFile>\n`,
    transactions: tx.length, lines: n,
  };
}

// ── Реквизиты ─────────────────────────────────────────────────────────────

export type RequisitesReason = "requisite_invalid";
const REQ_MAX: Record<keyof Requisites, number> = { legalName: 200, registrationNumber: 40, taxNumber: 40, street: 200, city: 100, postalCode: 20 };

/** Реквизиты организации для SAF-T: слова человека, формат по реестрам не сверяем. */
export function parseRequisites(input: Record<string, unknown>): { ok: true; value: Requisites } | { ok: false; reason: RequisitesReason; field: keyof Requisites } {
  const out = {} as Requisites;
  for (const k of Object.keys(REQ_MAX) as (keyof Requisites)[]) {
    const v = flat(input[k]);
    if (v.length > REQ_MAX[k] || /https?:\/\//i.test(v)) return { ok: false, reason: "requisite_invalid", field: k };
    out[k] = v || null;
  }
  return { ok: true, value: out };
}

export const REQUISITE_KEYS = Object.keys(REQ_MAX) as (keyof Requisites)[];

/**
 * Реквизиты от источника (слайс KT). Источник — Trientes, где реквизиты проверяет
 * модератор (BV), — пишет поле, если оно пустое или записано им же; поле, которое
 * организация правила в панели, он не трогает. Пустое значение от источника стирает
 * только своё поле. Не переданное поле не меняется.
 */
export function mergeSourceRequisites(current: Requisites, fromSource: readonly string[], incoming: Partial<Requisites>): { value: Requisites; fromSource: string[]; changed: (keyof Requisites)[] } {
  const value = { ...current };
  const mine = new Set(fromSource);
  const changed: (keyof Requisites)[] = [];
  for (const k of REQUISITE_KEYS) {
    if (!(k in incoming)) continue;
    const v = incoming[k] ?? null;
    const owned = mine.has(k) || current[k] === null;
    if (!owned) continue;
    if (v === null) {
      if (mine.has(k) && current[k] !== null) { value[k] = null; changed.push(k); }
      mine.delete(k);
      continue;
    }
    if (current[k] !== v) { value[k] = v; changed.push(k); }
    mine.add(k);
  }
  return { value, fromSource: REQUISITE_KEYS.filter((k) => mine.has(k)), changed };
}
