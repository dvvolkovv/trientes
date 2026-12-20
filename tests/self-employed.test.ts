import { describe, it, expect } from "vitest";
import {
  docBlocker,
  docTax,
  validateAccount,
  validateDoc,
  validateExpense,
  EXPENSE_CATEGORIES,
  SELF_EMPLOYED_PAY_METHODS,
  type AccountInput,
  type DocInput,
} from "@/lib/self-employed/rules";
import { selfEmployedDocsCsv, selfEmployedExpensesCsv, selfEmployedFileName } from "@/lib/self-employed/csv";
import en from "../messages/en.json";

const account: AccountInput = {
  currency: "EUR",
  countryCode: "AT",
  taxNumber: "ATU00000000",
  taxRegime: "VAT",
  taxPercent: "20",
  requisites: "Wien, Fleischmarkt 16",
  payoutCoin: "",
  payoutAddress: "",
};

const doc: DocInput = { kind: "INVOICE", note: "", payMethod: "", payCoin: "", payAmount: "", payRate: "", payTxHash: "" };

describe("личная бухгалтерия: настройка", () => {
  it("принимает валюту учёта и режим", () => {
    const res = validateAccount(account);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.currency).toBe("EUR");
      expect(res.value.taxPercent).toBe(20);
    }
  });

  it("валюта учёта обязательна и берётся из списка", () => {
    expect(validateAccount({ ...account, currency: "" })).toEqual({ ok: false, reason: "currency_invalid" });
    expect(validateAccount({ ...account, currency: "XXX" })).toEqual({ ok: false, reason: "currency_invalid" });
  });

  it("страна — две буквы, ссылка в налоговом номере не принимается", () => {
    expect(validateAccount({ ...account, countryCode: "Австрия" })).toEqual({ ok: false, reason: "country_invalid" });
    expect(validateAccount({ ...account, taxNumber: "https://evil.example" })).toEqual({
      ok: false,
      reason: "tax_number_invalid",
    });
  });

  it("монета и адрес кошелька — пара или ничего", () => {
    expect(validateAccount({ ...account, payoutCoin: "BTC" })).toEqual({ ok: false, reason: "payout_pair" });
    expect(validateAccount({ ...account, payoutAddress: "bc1qxyz" })).toEqual({ ok: false, reason: "payout_pair" });
  });

  it("негодный адрес под названную монету отвергается", () => {
    expect(validateAccount({ ...account, payoutCoin: "BTC", payoutAddress: "не адрес вовсе, а строка" })).toEqual({
      ok: false,
      reason: "payout_address_invalid",
    });
  });

  it("ставка выше ста — опечатка, а не ставка", () => {
    expect(validateAccount({ ...account, taxPercent: "500" })).toEqual({ ok: false, reason: "tax_percent_invalid" });
  });
});

describe("личная бухгалтерия: счёт и чек", () => {
  it("у счёта фактов платежа нет вовсе", () => {
    expect(validateDoc({ ...doc, payMethod: "CASH" })).toEqual({ ok: false, reason: "pay_on_invoice" });
    expect(validateDoc(doc).ok).toBe(true);
  });

  it("у чека способ оплаты обязателен", () => {
    expect(validateDoc({ ...doc, kind: "RECEIPT" })).toEqual({ ok: false, reason: "pay_method_required" });
    const res = validateDoc({ ...doc, kind: "RECEIPT", payMethod: "CASH" });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.payMethod).toBe("CASH");
  });

  it("крипта просит монету и сумму, хеш необязателен", () => {
    expect(validateDoc({ ...doc, kind: "RECEIPT", payMethod: "CRYPTO" })).toEqual({ ok: false, reason: "pay_coin_required" });
    expect(validateDoc({ ...doc, kind: "RECEIPT", payMethod: "CRYPTO", payCoin: "BTC" })).toEqual({
      ok: false,
      reason: "pay_amount_invalid",
    });
    const res = validateDoc({
      ...doc,
      kind: "RECEIPT",
      payMethod: "CRYPTO",
      payCoin: "btc",
      payAmount: "0,0011",
      payRate: "91000",
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.payCoin).toBe("BTC");
      expect(res.value.payAmount).toBeCloseTo(0.0011, 8);
      expect(res.value.payTxHash).toBe(null);
    }
  });

  it("налог выделяется из суммы, а режим сильнее ставки", () => {
    expect(docTax(120, 20, "VAT")).toEqual({ percent: 20, tax: 20 });
    expect(docTax(120, 20, "NOT_VAT")).toEqual({ percent: null, tax: null });
    expect(docTax(120, null, "VAT")).toEqual({ percent: null, tax: null });
  });
});

describe("личная бухгалтерия: какие бумаги можно выставить", () => {
  const base = { companyOrder: false, signedTotal: 100, currency: "EUR", actSigned: true, hasInvoice: false, hasReceipt: false };

  it("заказ предприятия в личную бухгалтерию не идёт", () => {
    expect(docBlocker("INVOICE", { ...base, companyOrder: true })).toBe("company_order");
  });

  it("без подписанной сметы счёт выставлять не на что", () => {
    expect(docBlocker("INVOICE", { ...base, signedTotal: null, currency: null })).toBe("no_quote");
  });

  it("чек — только по подписанному акту", () => {
    expect(docBlocker("RECEIPT", { ...base, actSigned: false })).toBe("no_act");
    expect(docBlocker("INVOICE", { ...base, actSigned: false })).toBe(null);
  });

  it("второй живой бумаги того же вида не бывает", () => {
    expect(docBlocker("INVOICE", { ...base, hasInvoice: true })).toBe("already_issued");
    expect(docBlocker("RECEIPT", { ...base, hasInvoice: true })).toBe(null);
  });
});

describe("личная бухгалтерия: расходы", () => {
  const today = "2026-12-20";
  const expense = { day: today, category: "fuel", amount: "42,50", currency: "EUR", note: "", orderId: "" };

  it("принимает запятую в сумме", () => {
    const res = validateExpense(expense, today);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.amount).toBeCloseTo(42.5, 2);
  });

  it("день в будущем расходом не является", () => {
    expect(validateExpense({ ...expense, day: "2026-12-21" }, today)).toEqual({ ok: false, reason: "day_invalid" });
  });

  it("категория берётся из реестра", () => {
    expect(validateExpense({ ...expense, category: "выдумка" }, today)).toEqual({ ok: false, reason: "category_invalid" });
  });

  it("ноль суммой не является", () => {
    expect(validateExpense({ ...expense, amount: "0" }, today)).toEqual({ ok: false, reason: "amount_invalid" });
  });
});

describe("личная бухгалтерия: выгрузка", () => {
  it("заголовки английские, BOM на месте, строки по времени", () => {
    const csv = selfEmployedDocsCsv([
      {
        id: "b",
        kind: "RECEIPT",
        number: 1,
        currency: "EUR",
        lines: [],
        total: 120,
        taxPercent: 20,
        taxTotal: 20,
        note: null,
        payMethod: "CASH",
        payCoin: null,
        payAmount: null,
        payRate: null,
        payTxHash: null,
        issuedAt: new Date("2026-12-19T10:00:00Z"),
        cancelledAt: null,
        cancelReason: null,
        orderNumber: 7,
        customer: "@someone",
      },
      {
        id: "a",
        kind: "INVOICE",
        number: 1,
        currency: "EUR",
        lines: [],
        total: 120,
        taxPercent: null,
        taxTotal: null,
        note: null,
        payMethod: null,
        payCoin: null,
        payAmount: null,
        payRate: null,
        payTxHash: null,
        issuedAt: new Date("2026-12-18T10:00:00Z"),
        cancelledAt: null,
        cancelReason: null,
        orderNumber: 7,
        customer: "@someone",
      },
    ]);
    expect(csv.startsWith("﻿kind,number,issued_at")).toBe(true);
    const lines = csv.trim().split("\n");
    expect(lines[1]?.startsWith("INVOICE")).toBe(true);
    expect(lines[2]?.startsWith("RECEIPT")).toBe(true);
  });

  it("у расходов свой набор столбцов и признак фотографии", () => {
    const csv = selfEmployedExpensesCsv([
      {
        id: "x",
        day: "2026-12-19",
        category: "fuel",
        amount: 42.5,
        currency: "EUR",
        note: null,
        orderId: null,
        orderNumber: null,
        photoUrl: "/api/self-employed-doc/x/aa.png",
      },
    ]);
    expect(csv).toContain("day,category,currency,amount,order_number,has_photo,note");
    expect(csv).toContain("yes");
  });

  it("имя файла узнаваемо и без чужих знаков", () => {
    expect(selfEmployedFileName("Ivan Petrov", "docs", "2026-12-01", "2026-12-20")).toBe(
      "trientes-ivan-petrov-docs-2026-12-01-2026-12-20.csv",
    );
  });
});

describe("граница: у каждого ключа есть слова", () => {
  const ns = (en as unknown as Record<string, Record<string, Record<string, string>>>).selfEmployed;

  it("у каждой категории расхода и способа оплаты есть подпись", () => {
    for (const key of EXPENSE_CATEGORIES) expect(ns.category[key], key).toBeTruthy();
    for (const key of SELF_EMPLOYED_PAY_METHODS) expect(ns.payMethod[key], key).toBeTruthy();
  });

  it("у каждой причины отказа есть слова, и лишних слов нет", () => {
    const reasons = [
      "currency_invalid",
      "country_invalid",
      "tax_number_invalid",
      "regime_invalid",
      "tax_percent_invalid",
      "payout_pair",
      "payout_address_invalid",
      "kind_invalid",
      "pay_method_required",
      "pay_method_invalid",
      "pay_coin_required",
      "pay_amount_invalid",
      "pay_rate_invalid",
      "pay_hash_invalid",
      "pay_on_invoice",
      "day_invalid",
      "category_invalid",
      "amount_invalid",
      "order_unknown",
      "company_order",
      "no_quote",
      "no_act",
      "already_issued",
      "reason_required",
      "daily_limit",
      "too_large",
      "bad_type",
      "bad_form",
      "save_failed",
      "not_active",
      "not_found",
      "unauth",
    ];
    for (const reason of reasons) expect(ns.error[reason], reason).toBeTruthy();
    expect(Object.keys(ns.error).filter((k) => !reasons.includes(k))).toEqual([]);
  });

  it("у каждого препятствия бумаги есть слова", () => {
    for (const key of ["company_order", "no_quote", "no_act", "already_issued"]) {
      expect(ns.blocker[key], key).toBeTruthy();
    }
  });
});
