import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  CERT_DEFAULT_MONTHS,
  cancelCertAllowed,
  certExpiry,
  certState,
  redeemPlan,
  validateCertIssue,
} from "@/lib/certificates/rules";
import { buildJournal, type JournalSale } from "@/lib/accounting/journal";

const now = new Date("2026-12-25T10:00:00Z");
const base = { amount: "50", currency: "EUR", months: "", payment: "CASH", email: null, name: null };

describe("выпуск сертификата", () => {
  it("принимает годный выпуск, срок по умолчанию — год", () => {
    const r = validateCertIssue(base, { issuedToday: 0 });
    expect(r.ok && r.value.months).toBe(CERT_DEFAULT_MONTHS);
  });
  it("отвергает словами: сумма, валюта, срок, способ, почта, потолок суток", () => {
    expect(validateCertIssue({ ...base, amount: "0" }, { issuedToday: 0 })).toEqual({ ok: false, reason: "amount_invalid" });
    expect(validateCertIssue({ ...base, amount: "20000" }, { issuedToday: 0 })).toEqual({ ok: false, reason: "amount_invalid" });
    expect(validateCertIssue({ ...base, currency: "BTC" }, { issuedToday: 0 })).toEqual({ ok: false, reason: "currency_invalid" });
    expect(validateCertIssue({ ...base, months: "61" }, { issuedToday: 0 })).toEqual({ ok: false, reason: "months_invalid" });
    expect(validateCertIssue({ ...base, payment: "CERTIFICATE" }, { issuedToday: 0 })).toEqual({ ok: false, reason: "payment_invalid" });
    expect(validateCertIssue({ ...base, email: "nope" }, { issuedToday: 0 })).toEqual({ ok: false, reason: "email_invalid" });
    expect(validateCertIssue(base, { issuedToday: 100 })).toEqual({ ok: false, reason: "daily_limit" });
  });
  it("срок — концом суток через N месяцев", () => {
    expect(certExpiry(now, 12).toISOString()).toBe("2027-12-25T23:59:59.000Z");
  });
});

describe("состояние и списание", () => {
  const live = { status: "ACTIVE", balance: 30, expiresAt: new Date("2027-01-01Z"), currency: "EUR" };
  it("состояние выводится: отменён старше пустого, пустой старше истёкшего", () => {
    expect(certState(live, now)).toBe("active");
    expect(certState({ ...live, balance: 0 }, now)).toBe("spent");
    expect(certState({ ...live, expiresAt: new Date("2026-01-01Z") }, now)).toBe("expired");
    expect(certState({ ...live, status: "CANCELLED" }, now)).toBe("cancelled");
  });
  it("частичное и полное списание", () => {
    expect(redeemPlan(live, { total: 50, currency: "EUR" }, now)).toEqual({ ok: true, amount: 30, rest: 20 });
    expect(redeemPlan(live, { total: 12.5, currency: "EUR" }, now)).toEqual({ ok: true, amount: 12.5, rest: 0 });
  });
  it("отказы своими словами", () => {
    expect(redeemPlan(null, { total: 1, currency: "EUR" }, now)).toEqual({ ok: false, reason: "certificate_unknown" });
    expect(redeemPlan(live, { total: 1, currency: "USD" }, now)).toEqual({ ok: false, reason: "certificate_currency" });
    expect(redeemPlan({ ...live, balance: 0 }, { total: 1, currency: "EUR" }, now)).toEqual({
      ok: false,
      reason: "certificate_spent",
    });
  });
  it("отмена требует причины", () => {
    expect(cancelCertAllowed({ status: "ACTIVE", reason: "x" })).toEqual({ ok: false, reason: "reason_required" });
    expect(cancelCertAllowed({ status: "CANCELLED", reason: "ошибка" })).toEqual({ ok: false, reason: "already_cancelled" });
  });
});

describe("журнал проводок", () => {
  const sale = (status: "COMPLETED" | "CANCELLED", certificateAmount: number): JournalSale => ({
    id: "s1",
    number: 1,
    createdAt: new Date("2026-12-10Z"),
    currency: "EUR",
    total: 50,
    taxTotal: 0,
    status,
    pointName: null,
    lines: [],
    certificateAmount,
  });
  const cert = {
    id: "c1",
    number: 1,
    createdAt: new Date("2026-12-05Z"),
    currency: "EUR",
    amount: 100,
    cancelledAt: new Date("2026-12-20Z"),
    cancelledBalance: 70,
  };
  const balanced = (j: ReturnType<typeof buildJournal>) => {
    const d = j.totals!.reduce((a, r) => a + r.debit, 0);
    const c = j.totals!.reduce((a, r) => a + r.credit, 0);
    return Math.round((d - c) * 100);
  };
  it("выпуск — обязательство, а не выручка; погашение закрывает расчёт с покупателем", () => {
    const j = buildJournal(
      { sales: [sale("COMPLETED", 30)], movements: [], cryptoOps: [], certificates: [cert] },
      { accountingCurrency: "EUR", from: new Date("2026-12-01Z"), to: new Date("2027-01-01Z") },
    );
    const gc = j.totals!.find((t) => t.account === "giftCertificates")!;
    // Выпуск 100 в кредит, погашение 30 и отмена 70 в дебет: обязательство закрыто.
    expect(gc).toEqual({ account: "giftCertificates", debit: 100, credit: 100 });
    expect(j.totals!.find((t) => t.account === "revenue")!.credit).toBe(50);
    expect(balanced(j)).toBe(0);
    expect(j.docs.map((d) => d.kind).sort()).toEqual(["CERT_CANCEL", "CERT_ISSUE", "SALE"]);
  });
  it("сторно отменённого чека возвращает обязательство", () => {
    const j = buildJournal(
      { sales: [sale("CANCELLED", 30)], movements: [], cryptoOps: [] },
      { accountingCurrency: "EUR" },
    );
    const storno = j.docs.find((d) => d.kind === "SALE_CANCEL")!;
    expect(storno.postings.find((p) => p.reason === "cert_redeem")!.amount).toBe(-30);
    // Продажа и сторно вместе: обязательство вернулось целиком.
    const gc = j.totals!.find((t) => t.account === "giftCertificates");
    expect(gc).toBeUndefined();
  });
});

describe("двери", () => {
  const src = (p: string) => readFileSync(p, "utf8");
  it("касса списывает тем же ядром, отмена чека возвращает", () => {
    expect(src("src/app/actions/sales.ts")).toContain("redeemCertificateTx");
    expect(src("src/lib/sales/cancel.ts")).toContain("reverseCertificateRedemptionTx");
  });
});
