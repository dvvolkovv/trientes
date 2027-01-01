import { describe, expect, it } from "vitest";
import { buildJournal, taxRatesOf, type JournalSale } from "@/lib/accounting/journal";
import { mapDoc } from "@/lib/books/map";

// Налог чека по ставкам уходит в Trientes Books строками налога со ставкой и базой (слайс KS).

const AT = new Date("2026-12-19T10:00:00Z");
const sale = (over: Partial<JournalSale> = {}): JournalSale => ({
  id: "s1", number: 1, createdAt: AT, currency: "EUR", total: 180, taxTotal: 25, status: "COMPLETED", pointName: null,
  lines: [
    { productId: "p1", name: "Tea", qty: 2, price: 60, taxPercent: 20, taxAmount: 20, unitCost: null, costCurrency: null },
    { productId: "p2", name: "Book", qty: 1, price: 55, taxPercent: 10, taxAmount: 5, unitCost: null, costCurrency: null },
    { productId: "p3", name: "Service", qty: 1, price: 5, taxPercent: 0, taxAmount: 0, unitCost: null, costCurrency: null },
  ],
  ...over,
});
const ctx = { baseCurrency: "EUR", bankId: "bank", walletOf: () => null };

describe("налог чека по ставкам", () => {
  it("ставки из снимков строк; строка без ставки — разбивки нет", () => {
    expect(taxRatesOf(sale(), 25)).toEqual([{ percent: 20, base: 100, tax: 20 }, { percent: 10, base: 50, tax: 5 }]);
    const noRate = sale({ lines: [{ productId: "p1", name: "Tea", qty: 2, price: 60, taxPercent: null, taxAmount: 20 }] });
    expect(taxRatesOf(noRate, 20)).toBeNull();
    expect(taxRatesOf(sale(), 26)).toBeNull();
  });

  it("строка налога делится по ставкам, сторно — обратной стороной", () => {
    const docs = buildJournal({ sales: [sale({ status: "CANCELLED" })], movements: [], cryptoOps: [], certificates: [] }, { accountingCurrency: "EUR" }).docs;
    const doc = docs.find((d) => d.kind === "SALE")!;
    const storno = docs.find((d) => d.kind === "SALE_CANCEL")!;
    const m = mapDoc(doc, ctx) as { lines: { accountKey?: string; side: string; amount: string; taxRate?: string; taxBase?: string }[] };
    const tax = m.lines.filter((l) => l.accountKey === "vat_output");
    expect(tax).toEqual([
      { accountKey: "vat_output", side: "C", amount: "20.00", taxRate: "20", taxBase: "100.00" },
      { accountKey: "vat_output", side: "C", amount: "5.00", taxRate: "10", taxBase: "50.00" },
    ]);
    const r = mapDoc(storno, ctx) as typeof m;
    expect(r.lines.filter((l) => l.accountKey === "vat_output").map((l) => [l.side, l.amount, l.taxBase])).toEqual([["D", "20.00", "100.00"], ["D", "5.00", "50.00"]]);
  });
});
