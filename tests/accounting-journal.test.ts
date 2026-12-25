import { describe, it, expect } from "vitest";
import fs from "node:fs";
import {
  buildJournal,
  type JournalCryptoOp,
  type JournalMovement,
  type JournalSale,
} from "@/lib/accounting/journal";
import { LEDGER_ACCOUNTS, LEDGER_DOC_KINDS, LEDGER_GAPS } from "@/lib/accounting/accounts";
import { journalCsv } from "@/lib/accounting/csv";

const AT = new Date("2026-12-19T10:00:00Z");

function sale(over: Partial<JournalSale> = {}): JournalSale {
  return {
    id: "s1",
    number: 1,
    createdAt: AT,
    currency: "EUR",
    total: 120,
    taxTotal: 20,
    status: "COMPLETED",
    pointName: "Shop",
    lines: [{ productId: "p1", name: "Tea", qty: 2, price: 60, taxAmount: 20, unitCost: 30, costCurrency: "EUR" }],
    ...over,
  };
}

function movement(over: Partial<JournalMovement> = {}): JournalMovement {
  return {
    id: "m1",
    kind: "RECEIPT",
    status: "DONE",
    qty: 10,
    createdAt: AT,
    productId: "p1",
    productName: "Tea",
    fromName: null,
    toName: "Shelf",
    unitCost: 7,
    costCurrency: "EUR",
    saleId: null,
    saleNumber: null,
    supplierName: "Supplier",
    note: null,
    ...over,
  };
}

function op(over: Partial<JournalCryptoOp> = {}): JournalCryptoOp {
  return {
    id: "c1",
    kind: "RECEIPT",
    coin: "BTC",
    amount: 0.01,
    currency: "EUR",
    fiatAmount: 900,
    happenedAt: AT,
    txHash: null,
    ...over,
  };
}

const EMPTY = { sales: [], movements: [], cryptoOps: [] };

describe("журнал проводок: продажа", () => {
  it("раскладывает чек на выручку и налог, база — вычитанием", () => {
    const j = buildJournal({ ...EMPTY, sales: [sale()] }, { accountingCurrency: "EUR" });
    const doc = j.docs[0]!;
    expect(doc.kind).toBe("SALE");
    const revenue = doc.postings.find((p) => p.reason === "revenue")!;
    const tax = doc.postings.find((p) => p.reason === "tax")!;
    expect(revenue.amount).toBe(100);
    expect(revenue.debit).toBe("receivable");
    expect(revenue.credit).toBe("revenue");
    expect(tax.amount).toBe(20);
    expect(tax.credit).toBe("taxPayable");
  });

  it("списывает себестоимость, когда она известна", () => {
    const j = buildJournal({ ...EMPTY, sales: [sale()] }, { accountingCurrency: "EUR" });
    const cogs = j.docs[0]!.postings.find((p) => p.reason === "cogs")!;
    expect(cogs.amount).toBe(60);
    expect(cogs.debit).toBe("cogs");
    expect(cogs.credit).toBe("inventory");
  });

  it("не списывает запас, когда себестоимость не названа, и называет это числом", () => {
    const j = buildJournal(
      { ...EMPTY, sales: [sale({ lines: [{ productId: "p1", name: "Tea", qty: 1, price: 10, unitCost: null, costCurrency: null }] })] },
      { accountingCurrency: "EUR" },
    );
    expect(j.docs[0]!.postings.some((p) => p.reason === "cogs")).toBe(false);
    expect(j.docs[0]!.gaps).toContain("cost_unknown");
    expect(j.costUnknownDocs).toBe(1);
  });

  it("себестоимость в другой валюте списанием не считается (правило HI)", () => {
    const j = buildJournal(
      { ...EMPTY, sales: [sale({ lines: [{ productId: "p1", name: "Tea", qty: 1, price: 10, unitCost: 4, costCurrency: "USD" }] })] },
      { accountingCurrency: "EUR" },
    );
    expect(j.docs[0]!.postings.some((p) => p.reason === "cogs")).toBe(false);
  });

  it("отменённый чек даёт сторно теми же счетами", () => {
    const j = buildJournal({ ...EMPTY, sales: [sale({ status: "CANCELLED" })] }, { accountingCurrency: "EUR" });
    // Отменённый чек — продажа и её сторно: выручка чека в сумме ноль, а не минус.
    expect(j.docs.map((d) => d.kind).sort()).toEqual(["SALE", "SALE_CANCEL"]);
    expect(j.totals!.find((r) => r.account === "revenue")).toBeUndefined();
    const doc = j.docs.find((d) => d.kind === "SALE_CANCEL")!;
    expect(doc.postings.find((p) => p.reason === "revenue")!.amount).toBe(-100);
    expect(doc.postings.find((p) => p.reason === "cogs")!.amount).toBe(-60);
  });
});

describe("журнал проводок: склад", () => {
  it("приход поднимает запас против расчётов с поставщиком", () => {
    const j = buildJournal({ ...EMPTY, movements: [movement()] }, { accountingCurrency: "EUR" });
    const p = j.docs[0]!.postings[0]!;
    expect(j.docs[0]!.kind).toBe("STOCK_IN");
    expect(p.debit).toBe("inventory");
    expect(p.credit).toBe("payable");
    expect(p.amount).toBe(70);
  });

  it("расход по чеку проводки не даёт: запас уже списан себестоимостью продаж", () => {
    const j = buildJournal(
      { ...EMPTY, movements: [movement({ kind: "ISSUE", saleId: "s1", saleNumber: 1, toName: null, fromName: "Shelf" })] },
      { accountingCurrency: "EUR" },
    );
    expect(j.docs[0]!.postings).toHaveLength(0);
    expect(j.docs[0]!.gaps).toContain("cogs_via_sale");
  });

  it("расход не по чеку списывает запас в недостачи", () => {
    const j = buildJournal(
      { ...EMPTY, movements: [movement({ kind: "ISSUE", fromName: "Shelf", toName: null })] },
      { accountingCurrency: "EUR" },
    );
    const p = j.docs[0]!.postings[0]!;
    expect(p.debit).toBe("inventoryDiff");
    expect(p.credit).toBe("inventory");
  });

  it("поправка в минус списывает запас, в плюс — приходует", () => {
    const minus = buildJournal({ ...EMPTY, movements: [movement({ kind: "ADJUST", qty: -3 })] }, { accountingCurrency: "EUR" });
    expect(minus.docs[0]!.postings[0]!.credit).toBe("inventory");
    const plus = buildJournal({ ...EMPTY, movements: [movement({ kind: "ADJUST", qty: 3 })] }, { accountingCurrency: "EUR" });
    expect(plus.docs[0]!.postings[0]!.debit).toBe("inventory");
  });

  it("перемещение между своими складами учёта не меняет", () => {
    const j = buildJournal(
      { ...EMPTY, movements: [movement({ kind: "TRANSFER", fromName: "A", toName: "B" })] },
      { accountingCurrency: "EUR" },
    );
    expect(j.docs[0]!.postings).toHaveLength(0);
    expect(j.docs[0]!.gaps).toContain("transfer_no_effect");
    expect(j.transferDocs).toBe(1);
  });

  it("отменённое движение проводки не даёт: её несёт встречное", () => {
    const j = buildJournal({ ...EMPTY, movements: [movement({ status: "CANCELLED" })] }, { accountingCurrency: "EUR" });
    expect(j.docs[0]!.postings).toHaveLength(0);
    expect(j.docs[0]!.gaps).toContain("cancelled");
  });
});

describe("журнал проводок: криптоучёт", () => {
  it("поступление монеты поднимает криптоактивы", () => {
    const j = buildJournal({ ...EMPTY, cryptoOps: [op()] }, { accountingCurrency: "EUR" });
    const p = j.docs[0]!.postings[0]!;
    expect(p.debit).toBe("cryptoAssets");
    expect(p.credit).toBe("receivable");
    expect(p.amount).toBe(900);
  });

  it("операция без фиатной стороны проводки не даёт (правило CR)", () => {
    const j = buildJournal({ ...EMPTY, cryptoOps: [op({ fiatAmount: null })] }, { accountingCurrency: "EUR" });
    expect(j.docs[0]!.postings).toHaveLength(0);
    expect(j.fiatUnknownOps).toBe(1);
  });

  it("конвертация и вывод переводят монету в деньги", () => {
    for (const kind of ["CONVERSION", "WITHDRAWAL"] as const) {
      const j = buildJournal({ ...EMPTY, cryptoOps: [op({ kind })] }, { accountingCurrency: "EUR" });
      const p = j.docs[0]!.postings[0]!;
      expect(p.debit).toBe("cash");
      expect(p.credit).toBe("cryptoAssets");
    }
  });
});

describe("журнал проводок: итоги", () => {
  it("без валюты учёта итогов нет, а документы есть", () => {
    const j = buildJournal({ ...EMPTY, sales: [sale()] }, { accountingCurrency: null });
    expect(j.totals).toBeNull();
    expect(j.docs).toHaveLength(1);
  });

  it("сумма дебетов равна сумме кредитов", () => {
    const j = buildJournal(
      { sales: [sale()], movements: [movement(), movement({ id: "m2", kind: "ADJUST", qty: -1 })], cryptoOps: [op()] },
      { accountingCurrency: "EUR" },
    );
    const debit = j.totals!.reduce((sum, r) => sum + r.debit, 0);
    const credit = j.totals!.reduce((sum, r) => sum + r.credit, 0);
    expect(Math.round(debit * 100)).toBe(Math.round(credit * 100));
  });

  it("документ в другой валюте в итог не идёт и назван числом", () => {
    const j = buildJournal(
      { ...EMPTY, sales: [sale(), sale({ id: "s2", number: 2, currency: "USD", lines: [] })] },
      { accountingCurrency: "EUR" },
    );
    expect(j.otherCurrencyDocs).toBe(1);
    const revenue = j.totals!.find((r) => r.account === "revenue")!;
    expect(revenue.credit).toBe(100);
  });

  it("новые документы стоят выше старых", () => {
    const older = sale({ id: "s0", number: 0, createdAt: new Date("2026-12-18T10:00:00Z") });
    const j = buildJournal({ ...EMPTY, sales: [older, sale()] }, { accountingCurrency: "EUR" });
    expect(j.docs[0]!.id).toBe("sale:s1");
  });
});

describe("выгрузка журнала", () => {
  it("даёт строку на проводку и не теряет документ без проводок", () => {
    const j = buildJournal(
      { sales: [sale()], movements: [movement({ kind: "TRANSFER", fromName: "A", toName: "B" })], cryptoOps: [] },
      { accountingCurrency: "EUR" },
    );
    const csv = journalCsv(j, "Europe/Vienna");
    const lines = csv.trim().split("\r\n");
    // Заголовок + три проводки чека + одна строка перемещения без проводок.
    expect(lines).toHaveLength(5);
    expect(lines[0]).toContain("debit_account");
    expect(csv).toContain("transfer_no_effect");
  });
});

describe("слова", () => {
  const en = JSON.parse(fs.readFileSync("messages/en.json", "utf8")) as Record<string, Record<string, unknown>>;
  const ns = en.cabinetAccounting as Record<string, Record<string, string>>;

  it("у каждого счёта, вида документа, причины и пробела есть строка", () => {
    for (const account of LEDGER_ACCOUNTS) expect(ns.account[account], account).toBeTruthy();
    for (const kind of LEDGER_DOC_KINDS) expect(ns.docKind[kind], kind).toBeTruthy();
    for (const gap of LEDGER_GAPS) expect(ns.gapDoc[gap], gap).toBeTruthy();
    const reasons = ["revenue", "tax", "cogs", "stock_in", "stock_out", "stock_adjust", "crypto_in", "crypto_out"];
    for (const reason of reasons) expect(ns.reason[reason], reason).toBeTruthy();
  });

  it("лишних строк для исчезнувших счетов и видов нет", () => {
    for (const key of Object.keys(ns.account)) expect(LEDGER_ACCOUNTS).toContain(key as never);
    for (const key of Object.keys(ns.docKind)) expect(LEDGER_DOC_KINDS).toContain(key as never);
    for (const key of Object.keys(ns.gapDoc)) expect(LEDGER_GAPS).toContain(key as never);
  });
});

describe("находки живого прогона", () => {
  it("без валюты учёта «в другой валюте» не утверждается", () => {
    const j = buildJournal(
      { ...EMPTY, sales: [sale(), sale({ id: "s2", number: 2, currency: "USD", lines: [] })] },
      { accountingCurrency: null },
    );
    expect(j.otherCurrencyDocs).toBe(0);
  });

  it("у чека с частично известной себестоимостью своё слово", () => {
    const j = buildJournal(
      {
        ...EMPTY,
        sales: [
          sale({
            lines: [
              { productId: "p1", name: "Tea", qty: 1, price: 10, unitCost: 4, costCurrency: "EUR" },
              { productId: "p2", name: "Lamp", qty: 1, price: 12, unitCost: null, costCurrency: null },
            ],
          }),
        ],
      },
      { accountingCurrency: "EUR" },
    );
    expect(j.docs[0]!.gaps).toContain("cost_unknown_lines");
    expect(j.docs[0]!.gaps).not.toContain("cost_unknown");
    expect(j.costUnknownDocs).toBe(1);
  });
});

describe("калитка модуля", () => {
  it("раздела нет, пока модуль бухгалтерии выключен", async () => {
    const { accountingEnabled } = await import("@/lib/accounting/gate");
    const row = { activities: ["goods"], kybStatus: null as string | null, moduleOverrides: null as unknown };
    expect(accountingEnabled(row)).toBe(true);
    expect(accountingEnabled({ ...row, moduleOverrides: { accounting: false } })).toBe(false);
  });
});

describe("возврат по отменённому чеку", () => {
  it("приход по чеку проводки не даёт: запас вернуло сторно чека", () => {
    const j = buildJournal(
      { ...EMPTY, movements: [movement({ kind: "RECEIPT", saleId: "s1", saleNumber: 1, supplierName: null })] },
      { accountingCurrency: "EUR" },
    );
    expect(j.docs[0]!.postings).toHaveLength(0);
    expect(j.docs[0]!.gaps).toContain("cogs_via_sale");
  });

  it("продажа и её отмена вместе с возвратом на полку не трогают запас сверх своего", () => {
    const sold = sale();
    const cancelled = sale({ status: "CANCELLED" });
    const back = movement({ id: "m9", kind: "RECEIPT", saleId: "s1", saleNumber: 1, qty: 2, unitCost: 30 });
    const j = buildJournal({ ...EMPTY, sales: [cancelled], movements: [back] }, { accountingCurrency: "EUR" });
    // Сторно вернуло ровно то, что списала продажа: 60 и −60 кредитом, в сумме ноль —
    // строки запасов в итогах нет вовсе, а возврат на полку второй проводки не дал.
    expect(j.totals!.find((r) => r.account === "inventory")).toBeUndefined();
    expect(sold.total).toBe(120);
  });
});
