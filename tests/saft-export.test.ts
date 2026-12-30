import { describe, expect, it } from "vitest";
import { buildSaft, saftBlock, saftFileName, xmlText, SAFT_ACCOUNT_ID, type SaftCompany } from "@/lib/accounting/saft";
import { LEDGER_ACCOUNTS } from "@/lib/accounting/accounts";
import type { JournalSummary } from "@/lib/accounting/journal";

function journal(postings: { debit: string; credit: string; amount: number; currency: string }[]): JournalSummary {
  return {
    docs: [
      {
        id: "sale:cm<1>",
        kind: "SALE",
        number: "№ 12",
        at: new Date("2026-03-05T23:30:00Z"),
        currency: "EUR",
        amount: 12,
        party: null,
        ref: { productName: "Tea & honey" },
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

const company: SaftCompany = {
  name: "Shop",
  legalName: "Shop GmbH",
  registrationNumber: "FN 123",
  taxNumber: "ATU1",
  countryCode: "AT",
  city: "Wien",
  street: "Ring 1",
  postalCode: "1010",
};

describe("SAF-T", () => {
  it("names the block before the click", () => {
    const j = journal([{ debit: "receivable", credit: "revenue", amount: 10, currency: "EUR" }]);
    expect(saftBlock({ company, accountingCurrency: null, journal: j })).toEqual({ reason: "currency_missing" });
    expect(saftBlock({ company: { ...company, countryCode: null }, accountingCurrency: "EUR", journal: j })).toEqual({ reason: "country_missing" });
    expect(
      saftBlock({ company: { ...company, registrationNumber: null, taxNumber: " " }, accountingCurrency: "EUR", journal: j }),
    ).toEqual({ reason: "registration_missing" });
    expect(saftBlock({ company, accountingCurrency: "USD", journal: j })).toEqual({ reason: "nothing_to_export" });
    expect(saftBlock({ company, accountingCurrency: "EUR", journal: j })).toBeNull();
  });

  it("builds a balanced ledger with our own chart", () => {
    const j = journal([
      { debit: "receivable", credit: "revenue", amount: 10, currency: "EUR" },
      { debit: "receivable", credit: "taxPayable", amount: -2, currency: "EUR" },
      { debit: "receivable", credit: "revenue", amount: 5, currency: "USD" },
    ]);
    const f = buildSaft({
      journal: j,
      company,
      accountingCurrency: "EUR",
      tz: "Europe/Vienna",
      fromDay: "2026-03-01",
      toDay: "2026-03-31",
      now: new Date("2026-04-01T00:00:00Z"),
    });
    expect(f.transactions).toBe(1);
    expect(f.lines).toBe(4);
    expect(f.skippedOtherCurrency).toBe(1);
    expect(f.body).toContain('<AuditFile xmlns="urn:OECD:StandardAuditFile-Taxation/2.00">');
    expect(f.body).toContain("<TotalDebit>12.00</TotalDebit>");
    expect(f.body).toContain("<TotalCredit>12.00</TotalCredit>");
    // День — в поясе отчёта: 23:30 UTC в Вене уже 6 марта.
    expect(f.body).toContain("<TransactionDate>2026-03-06</TransactionDate>");
    // Сторно — смена сторон, а не отрицательная сумма.
    expect(f.body).not.toMatch(/<Amount>-/);
    expect(f.body).toContain("Tea &amp; honey");
    expect(f.body).toContain("<TransactionID>sale:cm&lt;1&gt;</TransactionID>");
    // В плане счетов только использованные счета, своими номерами.
    expect(f.body).toContain(`<AccountID>${SAFT_ACCOUNT_ID.taxPayable}</AccountID>`);
    expect(f.body).not.toContain(`<AccountID>${SAFT_ACCOUNT_ID.cash}</AccountID>`);
    expect(f.body).toContain("<RegistrationNumber>FN 123</RegistrationNumber>");
    expect(f.body).toContain("<DefaultCurrencyCode>EUR</DefaultCurrencyCode>");
  });

  it("keeps account numbers unique and stable", () => {
    const ids = LEDGER_ACCOUNTS.map((a) => SAFT_ACCOUNT_ID[a]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(SAFT_ACCOUNT_ID.receivable).toBe("1010");
  });

  it("escapes and names the file", () => {
    expect(xmlText('a<b>&"\u0001')).toBe("a&lt;b&gt;&amp;&quot;");
    expect(saftFileName("Чай & Co", "2026-03-01", "2026-03-31")).toBe("SAF-T_trientes-co_2026-03-01_2026-03-31.xml");
  });
});
