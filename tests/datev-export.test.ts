import { describe, expect, it } from "vitest";
import {
  buildDatev,
  datevAmount,
  datevBlock,
  datevDocField,
  DATEV_COLUMNS,
  encodeCp1252,
  fiscalYearStart,
  parseDatevSettings,
  readDatevSettings,
  type DatevSettings,
} from "@/lib/accounting/datev";
import type { JournalSummary } from "@/lib/accounting/journal";

const settings: DatevSettings = {
  chart: "SKR03",
  advisor: 12345,
  client: 678,
  fiscalStartMonth: 1,
  accounts: { receivable: "1400", revenue: "8200", taxPayable: "1776" },
};

function journal(postings: { debit: string; credit: string; amount: number; currency: string }[]): JournalSummary {
  return {
    docs: [
      {
        id: "sale:1",
        kind: "SALE",
        number: "№ 12",
        at: new Date("2026-03-05T10:00:00Z"),
        currency: "EUR",
        amount: 12,
        party: "Wien",
        ref: { productName: "Tee \"grün\"" },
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

describe("DATEV: settings", () => {
  it("accepts a valid form and drops empty accounts", () => {
    const r = parseDatevSettings({ chart: "SKR04", advisor: "1001", client: "1", fiscalStartMonth: "7", accounts: { revenue: "4200", cogs: " " } });
    expect(r.ok && r.value.accounts).toEqual({ revenue: "4200" });
  });
  it("rejects bad numbers with their own reason", () => {
    expect(parseDatevSettings({ chart: "SKR05", advisor: 1001, client: 1, fiscalStartMonth: 1, accounts: {} })).toMatchObject({ reason: "chart_invalid" });
    expect(parseDatevSettings({ chart: "SKR03", advisor: 999, client: 1, fiscalStartMonth: 1, accounts: {} })).toMatchObject({ reason: "advisor_invalid" });
    expect(parseDatevSettings({ chart: "SKR03", advisor: 1001, client: 100000, fiscalStartMonth: 1, accounts: {} })).toMatchObject({ reason: "client_invalid" });
    expect(parseDatevSettings({ chart: "SKR03", advisor: 1001, client: 1, fiscalStartMonth: 13, accounts: {} })).toMatchObject({ reason: "fiscal_invalid" });
    expect(parseDatevSettings({ chart: "SKR03", advisor: 1001, client: 1, fiscalStartMonth: 1, accounts: { cash: "12a" } })).toMatchObject({ reason: "account_invalid", account: "cash" });
    expect(parseDatevSettings({ chart: "SKR03", advisor: 1001, client: 1, fiscalStartMonth: 1, accounts: { cash: "1000", revenue: "82000" } })).toMatchObject({ reason: "account_length" });
  });
  it("reads a broken stored value as no settings", () => {
    expect(readDatevSettings({ chart: "SKR03" })).toBeNull();
    expect(readDatevSettings(settings)).toEqual(settings);
  });
});

describe("DATEV: readiness", () => {
  const j = journal([{ debit: "receivable", credit: "revenue", amount: 10, currency: "EUR" }]);
  const base = { settings, accountingCurrency: "EUR", journal: j, fromDay: "2026-03-01", toDay: "2026-03-31" };
  it("passes when every used account is named", () => expect(datevBlock(base)).toBeNull());
  it("names the missing accounts", () => {
    const j2 = journal([{ debit: "cogs", credit: "inventory", amount: 3, currency: "EUR" }]);
    expect(datevBlock({ ...base, journal: j2 })).toEqual({ reason: "accounts_missing", accounts: ["inventory", "cogs"] });
  });
  it("needs euro and one fiscal year", () => {
    expect(datevBlock({ ...base, accountingCurrency: "USD" })).toEqual({ reason: "currency_not_eur" });
    expect(datevBlock({ ...base, fromDay: "2025-12-20", toDay: "2026-01-10" })).toEqual({ reason: "crosses_fiscal_year" });
    expect(datevBlock({ ...base, settings: null })).toEqual({ reason: "settings_missing" });
  });
  it("fiscal year honours the start month", () => {
    expect(fiscalYearStart("2026-03-05", 7)).toBe("2025-07-01");
    expect(fiscalYearStart("2026-08-05", 7)).toBe("2026-07-01");
  });
});

describe("DATEV: file", () => {
  it("writes header, 125 columns, comma decimals and DDMM dates", () => {
    const j = journal([
      { debit: "receivable", credit: "revenue", amount: 10, currency: "EUR" },
      { debit: "receivable", credit: "taxPayable", amount: 2, currency: "EUR" },
      { debit: "receivable", credit: "revenue", amount: -5.5, currency: "EUR" },
      { debit: "receivable", credit: "revenue", amount: 7, currency: "USD" },
    ]);
    const file = buildDatev({ journal: j, settings, tz: "Europe/Vienna", fromDay: "2026-03-01", toDay: "2026-03-31", now: new Date("2026-04-01T08:00:00Z"), companyName: "Laden" });
    const lines = file.body.split("\r\n").filter(Boolean);
    expect(DATEV_COLUMNS).toHaveLength(125);
    expect(lines[0].startsWith('"EXTF";700;21;"Buchungsstapel";13;20260401080000000;')).toBe(true);
    expect(lines[0]).toContain(";12345;678;20260101;4;20260301;20260331;");
    expect(lines[1].split(";")).toHaveLength(125);
    const row = lines[2].split(";");
    expect(row).toHaveLength(125);
    expect(row.slice(0, 3)).toEqual(["10,00", '"S"', '"EUR"']);
    expect(row[6]).toBe("1400");
    expect(row[7]).toBe("8200");
    expect(row[9]).toBe("0503");
    expect(row[10]).toBe('"VK12"');
    // Отрицательная проводка — та же пара счетов на стороне «H».
    expect(lines[4].split(";").slice(0, 2)).toEqual(["5,50", '"H"']);
    expect(file.lines).toBe(3);
    expect(file.skippedOtherCurrency).toBe(1);
    // Кавычки и точка с запятой в тексте не ломают столбцы.
    expect(lines[2]).toContain('"Verkauf Nr. 12 Tee ""grün"""');
  });
  it("encodes Windows-1252 and keeps the € sign", () => {
    expect(Array.from(encodeCp1252("ü€Ж"))).toEqual([0xfc, 0x80, 0x3f]);
  });
  it("cleans the document field", () => {
    expect(datevDocField("SALE", "№ 12")).toBe("VK12");
    expect(datevAmount(1234.5)).toBe("1234,50");
  });
});
