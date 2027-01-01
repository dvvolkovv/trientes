import { describe, expect, it } from "vitest";
import { coinString, mapDoc, reconcile, booksProfiles, BOOKS_RECONCILE_KEY } from "@/lib/books/map";
import { journalTotals } from "@/lib/books/sync";
import { LEDGER_ACCOUNTS } from "@/lib/accounting/accounts";
import type { JournalDoc } from "@/lib/accounting/journal";

const doc = (over: Partial<JournalDoc>): JournalDoc => ({
  id: "sale:s1", kind: "SALE", number: "№ 1", at: new Date("2026-12-10T12:00:00Z"),
  currency: "EUR", amount: 12, party: null, ref: {}, gaps: [],
  postings: [
    { debit: "receivable", credit: "revenue", amount: 10, currency: "EUR", reason: "revenue" },
    { debit: "receivable", credit: "taxPayable", amount: 2, currency: "EUR", reason: "tax" },
  ],
  ...over,
});
const ctx = { baseCurrency: "EUR", bankId: "bank1", walletOf: (c: string) => (c === "BTC" ? "w1" : null) };

describe("документ журнала → проводка сервиса", () => {
  it("каждый счёт журнала сопоставлен счёту плана", () => {
    for (const a of LEDGER_ACCOUNTS) expect(BOOKS_RECONCILE_KEY[a]).toBeTruthy();
  });

  it("продажа: ключи плана, дата, ключ документа", () => {
    const b = mapDoc(doc({}), ctx);
    expect(b).toMatchObject({ date: "2026-12-10", externalId: "hj:sale:s1" });
    if ("skip" in b) throw new Error();
    expect(b.lines).toEqual([
      { accountKey: "receivables", side: "D", amount: "10.00" },
      { accountKey: "sales", side: "C", amount: "10.00" },
      { accountKey: "receivables", side: "D", amount: "2.00" },
      { accountKey: "vat_output", side: "C", amount: "2.00" },
    ]);
  });

  it("сторно журнала — смена сторон, а не минус", () => {
    const b = mapDoc(doc({ id: "sale:s1:cancel", kind: "SALE_CANCEL", postings: [{ debit: "receivable", credit: "revenue", amount: -10, currency: "EUR", reason: "revenue" }] }), ctx);
    if ("skip" in b) throw new Error();
    expect(b.lines.map((l) => [l.accountKey, l.side, l.amount])).toEqual([["receivables", "C", "10.00"], ["sales", "D", "10.00"]]);
  });

  it("монета — кошельком в монете с оценкой продавца", () => {
    const b = mapDoc(doc({ id: "crypto:c1", ref: { coin: "btc", coinAmount: 0.0013 }, postings: [{ debit: "cryptoAssets", credit: "receivable", amount: 118.3, currency: "EUR", reason: "crypto_in" }] }), ctx);
    if ("skip" in b) throw new Error();
    expect(b.lines[0]).toEqual({ moneyAccount: "w1", side: "D", amount: "0.0013", baseAmount: "118.30" });
  });

  it("чего не знаем — документа нет, причина названа", () => {
    expect(mapDoc(doc({ currency: "USD" }), ctx)).toEqual({ skip: "other_currency" });
    expect(mapDoc(doc({ postings: [] }), ctx)).toEqual({ skip: "no_postings" });
    expect(mapDoc(doc({ ref: {}, postings: [{ debit: "cryptoAssets", credit: "receivable", amount: 5, currency: "EUR", reason: "crypto_in" }] }), ctx)).toEqual({ skip: "coin_unknown" });
    expect(mapDoc(doc({ postings: [{ debit: "cash", credit: "cryptoAssets", amount: 5, currency: "EUR", reason: "crypto_out" }], ref: { coin: "ETH", coinAmount: 1 } }), ctx)).toEqual({ skip: "wallet_missing" });
  });

  it("точка продажи — аналитикой проводки (слайс KU); нет аналитики — без неё", () => {
    const d = doc({ ref: { saleId: "s1", pointId: "p1" } });
    const b = mapDoc(d, { ...ctx, pointDimOf: (p) => (p === "p1" ? "dim1" : null) });
    if ("skip" in b) throw new Error();
    expect(b.dimensions).toEqual(["dim1"]);
    const c = mapDoc(d, ctx);
    if ("skip" in c) throw new Error();
    expect(c.dimensions).toBeUndefined();
  });

  it("количество монет без экспоненты", () => {
    expect(coinString(1e-7)).toBe("0.0000001");
    expect(coinString(2)).toBe("2");
  });
});

describe("сверка сальдо", () => {
  it("сальдо, а не обороты: продажа и её сторно сходятся с сервисом", () => {
    const docs = [doc({}), doc({ id: "sale:s1:cancel", postings: [{ debit: "receivable", credit: "revenue", amount: -10, currency: "EUR", reason: "revenue" }] })];
    const totals = journalTotals(docs, "EUR");
    const tb = [
      { system_key: "receivables", debit: "12", credit: "10" },
      { system_key: "sales", debit: "10", credit: "10" },
      { system_key: "vat_output", debit: "0", credit: "2" },
    ];
    expect(reconcile(totals, tb)).toEqual([]);
    expect(reconcile(totals, tb.slice(0, 2))).toEqual([{ key: "vat_output", journal: -2, books: 0 }]);
  });

  it("виды деятельности → профили сервиса", () => {
    expect(booksProfiles(["goods", "classes", "services", "lodging"]).sort()).toEqual(["services", "trade"]);
  });
});

describe("описание проводки словами (слайс KG)", () => {
  it("на языке учёта, без служебного кода", async () => {
    const { memoOf } = await import("@/lib/books/map");
    expect(memoOf("SALE_CANCEL", "№ 3", "ru")).toBe("Отмена продажи № 3");
    expect(memoOf("CERT_ISSUE", "№ 1", "en")).toBe("Gift certificate sold № 1");
    expect(memoOf("WRITE_OFF", "", "en")).toBe("Write-off");
  });
});
