import { describe, expect, it } from "vitest";
import {
  buildLedgerExport,
  formatDay,
  ledgerExportBlock,
  parseLedgerExportSettings,
  readLedgerExportSettings,
  type LedgerExportSettings,
} from "@/lib/accounting/ledger-export";
import type { JournalSummary } from "@/lib/accounting/journal";

function journal(postings: { debit: string; credit: string; amount: number; currency: string }[]): JournalSummary {
  return {
    docs: [
      {
        id: "sale:cmabc123",
        kind: "SALE",
        number: "№ 12",
        at: new Date("2026-03-05T10:00:00Z"),
        currency: "EUR",
        amount: 12,
        party: null,
        ref: { productName: "Tea, green" },
        postings: postings.map((p) => ({ ...p, reason: "revenue" })) as never,
        gaps: [],
      },
    ],
    totals: [],
    currency: "EUR",
    otherCurrencyDocs: 0,
    costUnknownDocs: 0,
    fiatUnknownOps: 0,
    transferDocs: 0,
    truncated: false,
  };
}

const xero: LedgerExportSettings = { dateFormat: "DMY", taxRate: "Tax Exempt", accounts: { receivable: "610", revenue: "200" } };
const qbo: LedgerExportSettings = { dateFormat: "MDY", accounts: { receivable: "Accounts Receivable", revenue: "Sales" } };

describe("ledger export settings", () => {
  it("parses and rejects", () => {
    expect(parseLedgerExportSettings("xero", { dateFormat: "DMY", taxRate: "Tax Exempt", accounts: { revenue: " 200 ", cash: "" } })).toEqual({
      ok: true,
      target: "xero",
      value: { dateFormat: "DMY", taxRate: "Tax Exempt", accounts: { revenue: "200" } },
    });
    expect(parseLedgerExportSettings("sage", { dateFormat: "DMY", accounts: {} })).toMatchObject({ reason: "target_invalid" });
    expect(parseLedgerExportSettings("xero", { dateFormat: "YMD", accounts: {} })).toMatchObject({ reason: "date_invalid" });
    expect(parseLedgerExportSettings("xero", { dateFormat: "DMY", taxRate: "", accounts: {} })).toMatchObject({ reason: "tax_rate_invalid" });
    expect(parseLedgerExportSettings("xero", { dateFormat: "DMY", taxRate: "A, B", accounts: {} })).toMatchObject({ reason: "tax_rate_invalid" });
    expect(parseLedgerExportSettings("xero", { dateFormat: "DMY", taxRate: "X", accounts: { revenue: "Sales income" } })).toMatchObject({
      reason: "account_invalid",
      account: "revenue",
    });
    // QuickBooks называет счёт именем: пробелы законны, налог не спрашивается.
    expect(parseLedgerExportSettings("quickbooks", { dateFormat: "MDY", accounts: { revenue: "Sales of Product Income" } })).toMatchObject({ ok: true });
  });

  it("reads bad records as missing, per target", () => {
    expect(readLedgerExportSettings({ xero: { dateFormat: "nope" }, quickbooks: qbo })).toEqual({ quickbooks: qbo });
    expect(readLedgerExportSettings(null)).toEqual({});
  });
});

describe("ledger export block", () => {
  const j = journal([{ debit: "receivable", credit: "revenue", amount: 10, currency: "EUR" }]);
  it("names the reason", () => {
    expect(ledgerExportBlock({ settings: null, accountingCurrency: "EUR", journal: j })).toEqual({ reason: "settings_missing" });
    expect(ledgerExportBlock({ settings: xero, accountingCurrency: null, journal: j })).toEqual({ reason: "currency_missing" });
    expect(ledgerExportBlock({ settings: xero, accountingCurrency: "USD", journal: j })).toEqual({ reason: "nothing_to_export" });
    expect(ledgerExportBlock({ settings: { ...xero, accounts: { revenue: "200" } }, accountingCurrency: "EUR", journal: j })).toEqual({
      reason: "accounts_missing",
      accounts: ["receivable"],
    });
    expect(ledgerExportBlock({ settings: xero, accountingCurrency: "EUR", journal: j })).toBeNull();
  });
});

describe("ledger export file", () => {
  it("formats days", () => {
    expect(formatDay("2026-03-05", "DMY")).toBe("05/03/2026");
    expect(formatDay("2026-03-05", "MDY")).toBe("03/05/2026");
  });

  it("builds an Xero manual journal: balanced, signed, without BOM", () => {
    const f = buildLedgerExport({
      target: "xero",
      journal: journal([
        { debit: "receivable", credit: "revenue", amount: 10, currency: "EUR" },
        { debit: "receivable", credit: "revenue", amount: -2.5, currency: "EUR" },
        { debit: "receivable", credit: "revenue", amount: 4, currency: "USD" },
      ]),
      settings: xero,
      accountingCurrency: "EUR",
      tz: "Europe/Vienna",
    });
    expect(f.body.charCodeAt(0)).not.toBe(0xfeff);
    const rows = f.body.trim().split("\r\n");
    expect(rows[0].startsWith("*Narration,*Date")).toBe(true);
    expect(rows.slice(1)).toEqual([
      '"Sale · No. 12 · Tea, green",05/03/2026,Revenue,610,Tax Exempt,10.00,,,,',
      '"Sale · No. 12 · Tea, green",05/03/2026,Revenue,200,Tax Exempt,-10.00,,,,',
      // Сторно — та же пара счетов со сменой сторон.
      '"Sale · No. 12 · Tea, green",05/03/2026,Revenue,200,Tax Exempt,2.50,,,,',
      '"Sale · No. 12 · Tea, green",05/03/2026,Revenue,610,Tax Exempt,-2.50,,,,',
    ]);
    expect(f).toMatchObject({ journals: 1, lines: 4, skippedOtherCurrency: 1 });
  });

  it("builds a QuickBooks journal entry with debit and credit columns", () => {
    const f = buildLedgerExport({
      target: "quickbooks",
      journal: journal([{ debit: "receivable", credit: "revenue", amount: 10, currency: "EUR" }]),
      settings: qbo,
      accountingCurrency: "EUR",
      tz: "Europe/Vienna",
    });
    const rows = f.body.trim().split("\r\n");
    expect(rows[0]).toBe("Journal No,Journal Date,Account,Debits,Credits,Description");
    expect(rows[1]).toBe('TR-salecmabc123,03/05/2026,Accounts Receivable,10.00,,"Sale · No. 12 · Tea, green — Revenue"');
    expect(rows[2]).toBe('TR-salecmabc123,03/05/2026,Sales,,10.00,"Sale · No. 12 · Tea, green — Revenue"');
  });
});
