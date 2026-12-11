import { describe, expect, it } from "vitest";
import {
  INVOICE_ID,
  canRetry,
  invoiceUnit,
  linkUnit,
  mapServiceStatus,
  offerUnit,
  parseScaled,
  sameAmount,
  sameUnit,
  shouldPoll,
  verifyInvoice,
  type InvoiceFacts,
  type OrderUnit,
} from "@/lib/shop-orders/rules";

const facts = (over: Partial<InvoiceFacts> = {}): InvoiceFacts => ({
  invoice: "inv_abcdefghijklmnopqrstuv",
  linkId: "pl_abcdefghijk",
  status: "new",
  amountUsd: "10",
  amount: null,
  fiatAmount: null,
  fiatCurrency: null,
  coinSymbol: null,
  version: 1,
  expiresAt: null,
  ...over,
});

describe("номер счёта", () => {
  it("принимается ровно в формате службы, регистр значим", () => {
    expect(INVOICE_ID.test("inv_abcdefghijklmnopqrstuv")).toBe(true);
    expect(INVOICE_ID.test("inv_ABCDEFGHIJKLMNOPQRSTUV")).toBe(true);
    expect(INVOICE_ID.test("inv_short")).toBe(false);
    expect(INVOICE_ID.test("inv_abcdefghijklmnopqrstuv ")).toBe(false);
    expect(INVOICE_ID.test("pl_abcdefghijk")).toBe(false);
    expect(INVOICE_ID.test("inv_abcdefghijklmnopqrstu/")).toBe(false);
  });
});

describe("сравнение сумм", () => {
  it("одна сумма в разной записи — равна", () => {
    expect(sameAmount("10", "10.0")).toBe(true);
    expect(sameAmount("10.000", "10")).toBe(true);
    expect(sameAmount("0.10", "0.1")).toBe(true);
  });

  it("другая сумма — не равна, даже на тысячную", () => {
    expect(sameAmount("10", "10.001")).toBe(false);
    expect(sameAmount("10.01", "10.1")).toBe(false);
  });

  it("не числом с плавающей точкой: длинная дробь сравнивается точно", () => {
    expect(sameAmount("485778521.58", "485778521.58")).toBe(true);
    expect(sameAmount("485778521.58", "485778521.57999998")).toBe(false);
    expect(sameAmount("0.00000001", "0.00000002")).toBe(false);
  });

  it("не сумма вовсе — не равна ничему", () => {
    expect(parseScaled("")).toBeNull();
    expect(parseScaled("-1")).toBeNull();
    expect(parseScaled("1.2.3")).toBeNull();
    expect(parseScaled("1e5")).toBeNull();
    expect(parseScaled(" 10 ")).toEqual({ int: BigInt(10), scale: 0 });
    expect(sameAmount("abc", "abc")).toBe(false);
  });
});

describe("единица цены и единица ссылки", () => {
  it("доллар — своя единица, не «валюта USD»", () => {
    expect(offerUnit("USD")).toEqual({ kind: "usd" });
    expect(offerUnit("usd")).toEqual({ kind: "usd" });
  });

  it("валюта из пересечения наших и службиных — валютная единица", () => {
    expect(offerUnit("EUR")).toEqual({ kind: "fiat", currency: "EUR" });
    expect(offerUnit("CZK")).toBeNull();
    expect(offerUnit("BTC")).toBeNull();
  });

  it("ссылка магазина читается в трёх видах", () => {
    expect(linkUnit({ unit: "usd" })).toEqual({ kind: "usd" });
    expect(linkUnit({ unit: "coin", coinSymbol: "BTC" })).toEqual({ kind: "coin", symbol: "BTC" });
    expect(linkUnit({ unit: "coin", coinSymbol: null })).toBeNull();
    expect(linkUnit({ unit: "EUR" })).toEqual({ kind: "fiat", currency: "EUR" });
    expect(linkUnit({ unit: "CZK" })).toBeNull();
  });

  it("монета сравнивается по тикеру без учёта регистра", () => {
    expect(sameUnit({ kind: "coin", symbol: "btc" }, { kind: "coin", symbol: "BTC" })).toBe(true);
    expect(sameUnit({ kind: "coin", symbol: "BTC" }, { kind: "coin", symbol: "ETH" })).toBe(false);
    expect(sameUnit({ kind: "usd" }, { kind: "fiat", currency: "USD" })).toBe(false);
  });
});

describe("сверка счёта с заказом", () => {
  const order = { linkId: "pl_abcdefghijk", unit: { kind: "usd" } as OrderUnit, amount: "10" };

  it("свой счёт на ту же сумму принимается", () => {
    expect(verifyInvoice(order, facts())).toEqual({ ok: true });
    expect(verifyInvoice(order, facts({ amountUsd: "10.00" }))).toEqual({ ok: true });
  });

  it("счёт по ссылке другого магазина отвергается первым", () => {
    const r = verifyInvoice(order, facts({ linkId: "pl_zzzzzzzzzzz", amountUsd: "999" }));
    expect(r).toEqual({ ok: false, reason: "link_mismatch" });
  });

  it("ссылки в ответе нет вовсе — тоже чужой счёт", () => {
    expect(verifyInvoice(order, facts({ linkId: null }))).toEqual({ ok: false, reason: "link_mismatch" });
  });

  it("сменившаяся единица отвергается", () => {
    const r = verifyInvoice(order, facts({ amountUsd: null, fiatAmount: "10", fiatCurrency: "EUR" }));
    expect(r).toEqual({ ok: false, reason: "unit_mismatch" });
  });

  it("другая сумма отвергается в каждой из трёх единиц", () => {
    expect(verifyInvoice(order, facts({ amountUsd: "10.001" }))).toEqual({
      ok: false,
      reason: "amount_mismatch",
    });
    const eur = { linkId: "pl_abcdefghijk", unit: { kind: "fiat", currency: "EUR" } as OrderUnit, amount: "9.90" };
    expect(
      verifyInvoice(eur, facts({ amountUsd: null, fiatAmount: "9.91", fiatCurrency: "EUR" })),
    ).toEqual({ ok: false, reason: "amount_mismatch" });
    expect(
      verifyInvoice(eur, facts({ amountUsd: null, fiatAmount: "9.900", fiatCurrency: "EUR" })),
    ).toEqual({ ok: true });
    const coin = { linkId: "pl_abcdefghijk", unit: { kind: "coin", symbol: "BTC" } as OrderUnit, amount: "0.0001" };
    expect(
      verifyInvoice(coin, facts({ amountUsd: null, amount: "0.00010", coinSymbol: "BTC" })),
    ).toEqual({ ok: true });
    expect(
      verifyInvoice(coin, facts({ amountUsd: null, amount: "0.0002", coinSymbol: "BTC" })),
    ).toEqual({ ok: false, reason: "amount_mismatch" });
  });

  it("не новый счёт отвергается последним — сумма и ссылка проверены раньше", () => {
    expect(verifyInvoice(order, facts({ status: "paid" }))).toEqual({ ok: false, reason: "not_new" });
    expect(verifyInvoice(order, facts({ status: "expired" }))).toEqual({ ok: false, reason: "not_new" });
  });

  it("единица счёта выводится из того, что служба назвала", () => {
    expect(invoiceUnit(facts())).toEqual({ kind: "usd" });
    expect(invoiceUnit(facts({ fiatCurrency: "USD", fiatAmount: "10" }))).toEqual({ kind: "usd" });
    expect(invoiceUnit(facts({ fiatCurrency: "EUR", fiatAmount: "10" }))).toEqual({
      kind: "fiat",
      currency: "EUR",
    });
    expect(invoiceUnit(facts({ amountUsd: null, coinSymbol: "ETH", amount: "1" }))).toEqual({
      kind: "coin",
      symbol: "ETH",
    });
    expect(invoiceUnit(facts({ amountUsd: null }))).toBeNull();
    expect(invoiceUnit(facts({ fiatCurrency: "CZK", fiatAmount: "10" }))).toBeNull();
  });
});

describe("статусы службы", () => {
  it("переводятся нашими словами, выплата магазину — это «оплачено»", () => {
    expect(mapServiceStatus("new")).toBe("AWAITING_PAYMENT");
    expect(mapServiceStatus("processing")).toBe("PROCESSING");
    expect(mapServiceStatus("paid")).toBe("PAID");
    expect(mapServiceStatus("payout_sent")).toBe("PAID");
    expect(mapServiceStatus("underpaid")).toBe("UNDERPAID");
    expect(mapServiceStatus("expired")).toBe("EXPIRED");
    expect(mapServiceStatus("refunded")).toBe("REFUNDED");
  });

  it("незнакомое слово не трогает прежний статус", () => {
    expect(mapServiceStatus("quantum")).toBeNull();
    expect(mapServiceStatus("")).toBeNull();
  });
});

describe("когда спрашивать службу", () => {
  const base = {
    status: "AWAITING_PAYMENT" as const,
    invoice: "inv_abcdefghijklmnopqrstuv",
    createdAt: new Date("2026-12-11T10:00:00Z"),
    checkedAt: null,
    expiresAt: new Date("2026-12-11T10:30:00Z"),
  };

  it("без счёта и после конечного статуса не спрашиваем", () => {
    expect(shouldPoll({ ...base, invoice: null }, new Date("2026-12-11T10:05:00Z"))).toBe(false);
    expect(shouldPoll({ ...base, status: "PAID" }, new Date("2026-12-11T10:05:00Z"))).toBe(false);
    expect(shouldPoll({ ...base, status: "EXPIRED" }, new Date("2026-12-11T10:05:00Z"))).toBe(false);
  });

  it("первые полчаса — раз в две минуты", () => {
    const now = new Date("2026-12-11T10:10:00Z");
    expect(shouldPoll({ ...base, checkedAt: new Date("2026-12-11T10:09:00Z") }, now)).toBe(false);
    expect(shouldPoll({ ...base, checkedAt: new Date("2026-12-11T10:07:30Z") }, now)).toBe(true);
  });

  it("дальше — раз в десять минут", () => {
    const now = new Date("2026-12-11T11:00:00Z");
    expect(shouldPoll({ ...base, checkedAt: new Date("2026-12-11T10:55:00Z") }, now)).toBe(false);
    expect(shouldPoll({ ...base, checkedAt: new Date("2026-12-11T10:49:00Z") }, now)).toBe(true);
  });

  it("через два часа после срока счёта перестаём", () => {
    expect(shouldPoll(base, new Date("2026-12-11T12:29:00Z"))).toBe(true);
    expect(shouldPoll(base, new Date("2026-12-11T12:31:00Z"))).toBe(false);
  });
});

describe("повтор оплаты", () => {
  it("только по слову службы, а не по своему таймеру", () => {
    expect(canRetry({ status: "AWAITING_INVOICE" })).toBe(true);
    expect(canRetry({ status: "EXPIRED" })).toBe(true);
    expect(canRetry({ status: "AWAITING_PAYMENT" })).toBe(false);
    expect(canRetry({ status: "PROCESSING" })).toBe(false);
    expect(canRetry({ status: "PAID" })).toBe(false);
    expect(canRetry({ status: "UNDERPAID" })).toBe(false);
  });
});
