/**
 * Выгрузка журнала проводок для Xero и QuickBooks Online (слайс KA) — второй и третий
 * форматы под конкретную программу после DATEV (JZ).
 *
 * Оба — ручные проводки (manual journal / journal entry) из CSV:
 * - **Xero** («Import manual journals»): столбцы `*Narration,*Date,Description,*AccountCode,
 *   *TaxRate,*Amount,…`; строки одной проводки делят описание и дату, дебет — сумма со
 *   знаком плюс, кредит — с минусом; ставка налога обязательна у каждой строки и
 *   называется **так, как она названа в организации** (у одной «Tax Exempt», у другой
 *   «No VAT»), поэтому её вписывает бухгалтер, а не мы;
 * - **QuickBooks Online** («Import journal entries»): `Journal No,Journal Date,Account,
 *   Debits,Credits,Description`; счёт называется **именем** из плана счетов компании, а
 *   столбцы импорт сопоставляет на своём экране.
 *
 * Те же три решения, что у DATEV, и по тем же причинам:
 * - **план счетов называет бухгалтер**: у нас десять счетов, у программы свой план;
 *   выгрузка не идёт, пока счёт, по которому есть проводка, не назван (правило JU);
 * - **налог — своя проводка** (DR), поэтому у Xero ставится ставка без налога, а не
 *   ставка, которая посчитала бы его второй раз;
 * - **в файл идут проводки только в валюте учёта**: ручная проводка обеих программ
 *   ведётся в базовой валюте организации, пересчёт по нашему курсу был бы нашим
 *   вычислением (CK, CL, EI). Прочие названы числом (правило BK).
 *
 * Пробного импорта не было — учётных записей Xero и QuickBooks у нас нет; файл собран
 * по описанию их шаблонов, и это сказано в записи слайса, а не обещано экраном.
 */
import { LEDGER_ACCOUNTS, type LedgerAccount, type LedgerDocKind } from "@/lib/accounting/accounts";
import type { JournalPosting, JournalSummary } from "@/lib/accounting/journal";
import { CSV_BOM, toCsv, type CsvCell } from "@/lib/reports/csv";
import { zonedDayKey } from "@/lib/reports/period";

export const LEDGER_EXPORT_TARGETS = ["xero", "quickbooks"] as const;
export type LedgerExportTarget = (typeof LEDGER_EXPORT_TARGETS)[number];

export const DATE_FORMATS = ["DMY", "MDY"] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

export type LedgerExportSettings = {
  /** Наш счёт → код (Xero) или имя (QuickBooks) счёта у организации. */
  accounts: Partial<Record<LedgerAccount, string>>;
  /** Порядок дня и месяца: импорт обеих программ читает дату по региону организации. */
  dateFormat: DateFormat;
  /** Только Xero: имя ставки без налога в этой организации. */
  taxRate?: string;
};

export type LedgerExportAll = Partial<Record<LedgerExportTarget, LedgerExportSettings>>;

export type LedgerExportReason = "target_invalid" | "date_invalid" | "tax_rate_invalid" | "account_invalid";

/** Предел длины поля счёта: код Xero — до 10 знаков, имя счёта QuickBooks — до 100. */
const ACCOUNT_MAX: Record<LedgerExportTarget, number> = { xero: 10, quickbooks: 100 };

export function isLedgerExportTarget(v: unknown): v is LedgerExportTarget {
  return typeof v === "string" && (LEDGER_EXPORT_TARGETS as readonly string[]).includes(v);
}

/** Разбор формы. Пустое поле счёта — «не назван», а не пустая строка в файле (правило BD). */
export function parseLedgerExportSettings(
  target: unknown,
  input: { accounts: unknown; dateFormat: unknown; taxRate?: unknown },
):
  | { ok: true; target: LedgerExportTarget; value: LedgerExportSettings }
  | { ok: false; reason: LedgerExportReason; account?: LedgerAccount } {
  if (!isLedgerExportTarget(target)) return { ok: false, reason: "target_invalid" };
  const dateFormat = String(input.dateFormat ?? "");
  if (!(DATE_FORMATS as readonly string[]).includes(dateFormat)) return { ok: false, reason: "date_invalid" };

  let taxRate: string | undefined;
  if (target === "xero") {
    taxRate = flat(input.taxRate);
    if (!taxRate || taxRate.length > 50 || /[,"]/.test(taxRate)) return { ok: false, reason: "tax_rate_invalid" };
  }

  const raw = (input.accounts && typeof input.accounts === "object" ? input.accounts : {}) as Record<string, unknown>;
  const accounts: Partial<Record<LedgerAccount, string>> = {};
  for (const key of LEDGER_ACCOUNTS) {
    const value = flat(raw[key]);
    if (value === "") continue;
    const okShape =
      target === "xero" ? /^[A-Za-z0-9.\-_]+$/.test(value) : !/[\u0000-\u001f]/.test(value);
    if (!okShape || value.length > ACCOUNT_MAX[target]) return { ok: false, reason: "account_invalid", account: key };
    accounts[key] = value;
  }

  return { ok: true, target, value: { accounts, dateFormat: dateFormat as DateFormat, ...(taxRate ? { taxRate } : {}) } };
}

/** Чтение из базы: негодная запись цели — «настроек нет», а не половина настроек. */
export function readLedgerExportSettings(raw: unknown): LedgerExportAll {
  const out: LedgerExportAll = {};
  if (!raw || typeof raw !== "object") return out;
  for (const target of LEDGER_EXPORT_TARGETS) {
    const r = (raw as Record<string, unknown>)[target];
    if (!r || typeof r !== "object") continue;
    const x = r as Record<string, unknown>;
    const parsed = parseLedgerExportSettings(target, { accounts: x.accounts, dateFormat: x.dateFormat, taxRate: x.taxRate });
    if (parsed.ok) out[target] = parsed.value;
  }
  return out;
}

function flat(v: unknown): string {
  return String(v ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export type LedgerExportBlock =
  | { reason: "settings_missing" }
  | { reason: "currency_missing" }
  | { reason: "accounts_missing"; accounts: LedgerAccount[] }
  | { reason: "nothing_to_export" };

/** Счета, по которым в периоде есть проводка в валюте учёта. */
export function usedAccountsIn(journal: JournalSummary, currency: string | null): LedgerAccount[] {
  const used = new Set<LedgerAccount>();
  if (!currency) return [];
  for (const doc of journal.docs) {
    for (const p of doc.postings) {
      if (p.currency !== currency) continue;
      used.add(p.debit);
      used.add(p.credit);
    }
  }
  return LEDGER_ACCOUNTS.filter((a) => used.has(a));
}

/** Можно ли выгружать — одно правило на экран и на маршрут (правило BI, приём `datevBlock`). */
export function ledgerExportBlock(input: {
  settings: LedgerExportSettings | null | undefined;
  accountingCurrency: string | null;
  journal: JournalSummary;
}): LedgerExportBlock | null {
  if (!input.settings) return { reason: "settings_missing" };
  if (!input.accountingCurrency) return { reason: "currency_missing" };
  const used = usedAccountsIn(input.journal, input.accountingCurrency);
  if (used.length === 0) return { reason: "nothing_to_export" };
  const missing = used.filter((a) => !input.settings?.accounts[a]);
  if (missing.length > 0) return { reason: "accounts_missing", accounts: missing };
  return null;
}

/** Слова формата, а не экрана: файл читает англоязычная программа (как CSV журнала, HJ). */
const DOC_TEXT: Record<LedgerDocKind, string> = {
  SALE: "Sale",
  SALE_CANCEL: "Sale reversal",
  STOCK_IN: "Stock receipt",
  STOCK_OUT: "Stock issue",
  STOCK_ADJUST: "Stock adjustment",
  STOCK_TRANSFER: "Stock transfer",
  CRYPTO_RECEIPT: "Crypto receipt",
  CRYPTO_CONVERSION: "Crypto conversion",
  CRYPTO_WITHDRAWAL: "Crypto withdrawal",
  CERT_ISSUE: "Gift certificate issued",
  CERT_CANCEL: "Gift certificate cancelled",
  WRITE_OFF: "Stock write-off",
  WRITE_OFF_RETURN: "Write-off reversal",
};

/** Слова причины проводки в описании строки — код («revenue») программе ничего не скажет. */
const REASON_TEXT: Record<JournalPosting["reason"], string> = {
  revenue: "Revenue",
  tax: "Tax",
  cogs: "Cost of goods sold",
  stock_in: "Stock in",
  stock_out: "Stock out",
  stock_adjust: "Stock adjustment",
  write_off: "Write-off",
  return_supplier: "Return to supplier",
  crypto_in: "Crypto in",
  crypto_out: "Crypto out",
  cert_issue: "Gift certificate issued",
  cert_redeem: "Gift certificate redeemed",
  cert_cancel: "Gift certificate cancelled",
};

export function formatDay(day: string, format: DateFormat): string {
  const [y, m, d] = day.split("-");
  return format === "DMY" ? `${d}/${m}/${y}` : `${m}/${d}/${y}`;
}

function money(v: number): string {
  return v.toFixed(2);
}

export type LedgerExportFile = { body: string; journals: number; lines: number; skippedOtherCurrency: number };

/**
 * Сборка файла. Одна проводка нашего журнала — две строки (дебет и кредит), документ —
 * одна ручная проводка программы. Отрицательная проводка (сторно) идёт той же парой
 * счетов со сменой сторон, а не отрицательным дебетом: QuickBooks знака в столбце
 * «Debits» не принимает, и правило одно на оба формата.
 */
export function buildLedgerExport(input: {
  target: LedgerExportTarget;
  journal: JournalSummary;
  settings: LedgerExportSettings;
  accountingCurrency: string;
  tz: string;
}): LedgerExportFile {
  const { target, settings } = input;
  const rows: CsvCell[][] = [
    target === "xero"
      ? ["*Narration", "*Date", "Description", "*AccountCode", "*TaxRate", "*Amount", "TrackingName1", "TrackingOption1", "TrackingName2", "TrackingOption2"]
      : ["Journal No", "Journal Date", "Account", "Debits", "Credits", "Description"],
  ];
  let skipped = 0;
  let lines = 0;
  let journals = 0;
  const docs = [...input.journal.docs].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
  for (const doc of docs) {
    const day = formatDay(zonedDayKey(doc.at, input.tz), settings.dateFormat);
    const narration = [DOC_TEXT[doc.kind], doc.number.replace("№", "No.").replace(/\s+/g, " ").trim(), doc.ref.productName]
      .filter(Boolean)
      .join(" · ")
      .slice(0, 250);
    const journalNo = `TR-${doc.id.replace(/[^A-Za-z0-9]/g, "").slice(-14)}`.slice(0, 21);
    let wrote = false;
    for (const p of doc.postings) {
      if (p.currency !== input.accountingCurrency) {
        skipped += 1;
        continue;
      }
      const amount = Math.abs(p.amount);
      if (amount === 0) continue;
      const [dr, cr] = p.amount >= 0 ? [p.debit, p.credit] : [p.credit, p.debit];
      const desc = REASON_TEXT[p.reason] ?? p.reason;
      if (target === "xero") {
        rows.push([narration, day, desc, settings.accounts[dr] ?? "", settings.taxRate ?? "", money(amount), "", "", "", ""]);
        rows.push([narration, day, desc, settings.accounts[cr] ?? "", settings.taxRate ?? "", money(-amount), "", "", "", ""]);
      } else {
        rows.push([journalNo, day, settings.accounts[dr] ?? "", money(amount), "", `${narration} — ${desc}`]);
        rows.push([journalNo, day, settings.accounts[cr] ?? "", "", money(amount), `${narration} — ${desc}`]);
      }
      lines += 2;
      wrote = true;
    }
    if (wrote) journals += 1;
  }
  // Без BOM: файл читает импорт программы, а не Excel человека, и знак перед «*Narration»
  // был бы для него частью имени столбца.
  return { body: toCsv(rows).slice(CSV_BOM.length), journals, lines, skippedOtherCurrency: skipped };
}

export function ledgerExportFileName(target: LedgerExportTarget, companyName: string, fromDay: string, toDay: string): string {
  const slug =
    companyName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "company";
  return `${target === "xero" ? "xero-manual-journals" : "quickbooks-journal-entries"}_trientes-${slug}_${fromDay}_${toDay}.csv`;
}
