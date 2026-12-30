/**
 * Выгрузка журнала проводок в формате SAF-T (слайс KB) — четвёртый формат после DATEV
 * (JZ), Xero и QuickBooks (KA).
 *
 * SAF-T (Standard Audit File for Tax, OECD) — файл для налоговой проверки, а не для
 * импорта в программу: он описывает **собственную** главную книгу фирмы. Отсюда главное
 * отличие от прошлых форматов — **соответствия счетов не нужно**: план счетов в файле наш
 * (`MasterFiles/GeneralLedgerAccounts`, десять счетов HJ), и проверяющий читает именно
 * его. Настроек у выгрузки нет вовсе.
 *
 * Что честно, а что нет:
 * - собран **базовый OECD SAF-T 2.00**, раздел главной книги (`GeneralLedgerEntries`);
 *   у стран свои варианты (Австрия — SAF-T AT 1.01, Норвегия — SAF-T Financial 1.30,
 *   Польша — JPK) со своими схемами и обязательными полями, и выдавать наш файл за
 *   национальный было бы обещанием, которого схема страны не подтверждала. Сверки с XSD
 *   нет — схемы у нас нет;
 * - покупателей и поставщиков в файле нет: чек у нас обычно анонимный, а выдумывать
 *   контрагента нельзя (правило BD);
 * - в файл идут проводки только в валюте учёта (`DefaultCurrencyCode`), прочие названы
 *   числом — пересчёт по нашему курсу был бы нашим вычислением (CK, CL, EI).
 */
import { LEDGER_ACCOUNTS, type LedgerAccount, type LedgerDocKind } from "@/lib/accounting/accounts";
import type { JournalPosting, JournalSummary } from "@/lib/accounting/journal";
import { zonedDayKey } from "@/lib/reports/period";
import { usedAccountsIn } from "@/lib/accounting/ledger-export";

export const SAFT_VERSION = "2.00";
export const SAFT_NS = "urn:OECD:StandardAuditFile-Taxation/2.00";

/** Номер счёта в нашем плане — постоянный, порядок реестра HJ. */
export const SAFT_ACCOUNT_ID: Record<LedgerAccount, string> = Object.fromEntries(
  LEDGER_ACCOUNTS.map((a, i) => [a, String(1000 + (i + 1) * 10)]),
) as Record<LedgerAccount, string>;

/** Вид счёта по OECD: актив, обязательство, доход, расход. */
const ACCOUNT_TYPE: Record<LedgerAccount, string> = {
  receivable: "Asset",
  revenue: "Income",
  taxPayable: "Liability",
  inventory: "Asset",
  cogs: "Expense",
  payable: "Liability",
  cryptoAssets: "Asset",
  cash: "Asset",
  inventoryDiff: "Expense",
  giftCertificates: "Liability",
};

/** Слова файла английские: его читает проверяющий, а не наш экран (как CSV журнала HJ). */
const ACCOUNT_TEXT: Record<LedgerAccount, string> = {
  receivable: "Receivables from customers",
  revenue: "Revenue (net of tax)",
  taxPayable: "Tax payable",
  inventory: "Inventory",
  cogs: "Cost of goods sold",
  payable: "Payables to suppliers",
  cryptoAssets: "Crypto assets",
  cash: "Cash and bank",
  inventoryDiff: "Inventory differences",
  giftCertificates: "Gift certificate liabilities",
};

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

export type SaftCompany = {
  name: string;
  legalName: string;
  registrationNumber: string | null;
  taxNumber: string | null;
  countryCode: string | null;
  city: string | null;
  street: string | null;
  postalCode: string | null;
};

export type SaftBlock =
  | { reason: "currency_missing" }
  | { reason: "country_missing" }
  | { reason: "registration_missing" }
  | { reason: "nothing_to_export" };

/** Можно ли выгружать — одно правило на экран и на маршрут (приём `datevBlock`). */
export function saftBlock(input: {
  company: Pick<SaftCompany, "countryCode" | "registrationNumber" | "taxNumber">;
  accountingCurrency: string | null;
  journal: JournalSummary;
}): SaftBlock | null {
  if (!input.accountingCurrency) return { reason: "currency_missing" };
  if (!input.company.countryCode || !/^[A-Z]{2}$/.test(input.company.countryCode)) return { reason: "country_missing" };
  if (!input.company.registrationNumber?.trim() && !input.company.taxNumber?.trim()) {
    return { reason: "registration_missing" };
  }
  if (usedAccountsIn(input.journal, input.accountingCurrency).length === 0) return { reason: "nothing_to_export" };
  return null;
}

/** Экранирование XML; управляющие знаки (кроме перевода строки) в XML 1.0 запрещены. */
export function xmlText(v: string): string {
  return v
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function el(name: string, value: string | number | null | undefined, indent: string): string {
  if (value === null || value === undefined || value === "") return "";
  return `${indent}<${name}>${xmlText(String(value))}</${name}>\n`;
}

function money(v: number): string {
  return v.toFixed(2);
}

export type SaftFile = { body: string; transactions: number; lines: number; skippedOtherCurrency: number };

/**
 * Сборка файла. Документ журнала — одна транзакция, проводка — две строки (дебет и
 * кредит); сторно идёт той же парой счетов со сменой сторон, а не отрицательной суммой:
 * у OECD сумма в `DebitAmount`/`CreditAmount` неотрицательна.
 */
export function buildSaft(input: {
  journal: JournalSummary;
  company: SaftCompany;
  accountingCurrency: string;
  tz: string;
  fromDay: string;
  toDay: string;
  now: Date;
}): SaftFile {
  const { company, accountingCurrency: cur, tz } = input;
  const docs = [...input.journal.docs].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));

  let skipped = 0;
  let lines = 0;
  let totalDebit = 0;
  let totalCredit = 0;
  const tx: string[] = [];
  const used = new Set<LedgerAccount>();

  for (const doc of docs) {
    const day = zonedDayKey(doc.at, tz);
    const desc = [DOC_TEXT[doc.kind], doc.number.replace("№", "No.").replace(/\s+/g, " ").trim(), doc.ref.productName]
      .filter(Boolean)
      .join(" · ");
    const body: string[] = [];
    for (const p of doc.postings) {
      if (p.currency !== cur) {
        skipped += 1;
        continue;
      }
      const amount = Math.round(Math.abs(p.amount) * 100) / 100;
      if (amount === 0) continue;
      const [dr, cr] = p.amount >= 0 ? [p.debit, p.credit] : [p.credit, p.debit];
      used.add(dr);
      used.add(cr);
      const lineDesc = REASON_TEXT[p.reason] ?? p.reason;
      for (const [acc, side] of [
        [dr, "DebitAmount"],
        [cr, "CreditAmount"],
      ] as const) {
        lines += 1;
        body.push(
          `        <Line>\n` +
            el("RecordID", String(lines), "          ") +
            el("AccountID", SAFT_ACCOUNT_ID[acc], "          ") +
            el("Description", lineDesc, "          ") +
            `          <${side}>\n` +
            el("Amount", money(amount), "            ") +
            `          </${side}>\n` +
            `        </Line>\n`,
        );
      }
      totalDebit += amount;
      totalCredit += amount;
    }
    if (body.length === 0) continue;
    const [y, m] = day.split("-");
    tx.push(
      `      <Transaction>\n` +
        el("TransactionID", doc.id, "        ") +
        el("Period", String(Number(m)), "        ") +
        el("PeriodYear", y, "        ") +
        el("TransactionDate", day, "        ") +
        el("Description", desc.slice(0, 256), "        ") +
        el("SystemEntryDate", day, "        ") +
        el("GLPostingDate", day, "        ") +
        body.join("") +
        `      </Transaction>\n`,
    );
  }

  const regNo = company.registrationNumber?.trim() || company.taxNumber?.trim() || "";
  const accounts = LEDGER_ACCOUNTS.filter((a) => used.has(a));
  const created = input.now.toISOString().slice(0, 10);

  const header =
    `  <Header>\n` +
    el("AuditFileVersion", SAFT_VERSION, "    ") +
    el("AuditFileCountry", company.countryCode ?? "", "    ") +
    el("AuditFileDateCreated", created, "    ") +
    el("SoftwareCompanyName", "Trientes", "    ") +
    el("SoftwareID", "Trientes accounting journal", "    ") +
    el("SoftwareVersion", "1", "    ") +
    `    <Company>\n` +
    el("RegistrationNumber", regNo, "      ") +
    el("Name", company.legalName || company.name, "      ") +
    `      <Address>\n` +
    el("StreetName", company.street, "        ") +
    el("City", company.city, "        ") +
    el("PostalCode", company.postalCode, "        ") +
    el("Country", company.countryCode, "        ") +
    `      </Address>\n` +
    (company.taxNumber?.trim()
      ? `      <TaxRegistration>\n` + el("TaxRegistrationNumber", company.taxNumber.trim(), "        ") + `      </TaxRegistration>\n`
      : "") +
    `    </Company>\n` +
    el("DefaultCurrencyCode", cur, "    ") +
    `    <SelectionCriteria>\n` +
    el("SelectionStartDate", input.fromDay, "      ") +
    el("SelectionEndDate", input.toDay, "      ") +
    `    </SelectionCriteria>\n` +
    el("TaxAccountingBasis", "A", "    ") +
    `  </Header>\n`;

  const master =
    `  <MasterFiles>\n` +
    `    <GeneralLedgerAccounts>\n` +
    accounts
      .map(
        (a) =>
          `      <Account>\n` +
          el("AccountID", SAFT_ACCOUNT_ID[a], "        ") +
          el("AccountDescription", ACCOUNT_TEXT[a], "        ") +
          el("AccountType", ACCOUNT_TYPE[a], "        ") +
          `      </Account>\n`,
      )
      .join("") +
    `    </GeneralLedgerAccounts>\n` +
    `  </MasterFiles>\n`;

  const gl =
    `  <GeneralLedgerEntries>\n` +
    el("NumberOfEntries", String(tx.length), "    ") +
    el("TotalDebit", money(totalDebit), "    ") +
    el("TotalCredit", money(totalCredit), "    ") +
    `    <Journal>\n` +
    el("JournalID", "GL", "      ") +
    el("Description", "Trientes accounting journal", "      ") +
    el("Type", "GL", "      ") +
    tx.join("") +
    `    </Journal>\n` +
    `  </GeneralLedgerEntries>\n`;

  const body =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<AuditFile xmlns="${SAFT_NS}">\n` +
    header +
    master +
    gl +
    `</AuditFile>\n`;

  return { body, transactions: tx.length, lines, skippedOtherCurrency: skipped };
}

export function saftFileName(companyName: string, fromDay: string, toDay: string): string {
  const slug =
    companyName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "company";
  return `SAF-T_trientes-${slug}_${fromDay}_${toDay}.xml`;
}
