import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  anyPayMethod,
  cashAcceptAllowed,
  chargeAmount,
  isClassPayMethod,
  isPaid,
  payMethodsFor,
  paymentState,
} from "@/lib/classes/payment";

const link = { linkId: "pl_abcdefghijk", unit: "EUR", coinSymbol: null, hiddenAt: null };
const price = { amount: 25, currency: "EUR" };

describe("способы оплаты записи", () => {
  it("без ссылки приёма платежей онлайна нет вовсе", () => {
    const m = payMethodsFor({ price, payLink: null, hasPass: false });
    expect(m).toEqual({ cash: true, online: false, pass: false });
  });

  it("живая ссылка той же валюты открывает онлайн", () => {
    expect(payMethodsFor({ price, payLink: link, hasPass: false }).online).toBe(true);
  });

  it("ссылка другой единицы онлайна не открывает", () => {
    expect(payMethodsFor({ price, payLink: { ...link, unit: "usd" }, hasPass: false }).online).toBe(false);
    expect(payMethodsFor({ price: { amount: 1, currency: "CZK" }, payLink: link, hasPass: false }).online).toBe(false);
  });

  it("скрытая надзором ссылка онлайна не открывает", () => {
    expect(payMethodsFor({ price, payLink: { ...link, hiddenAt: new Date() }, hasPass: false }).online).toBe(false);
  });

  it("без публичной цены остаётся только абонемент", () => {
    const m = payMethodsFor({ price: null, payLink: link, hasPass: true });
    expect(m).toEqual({ cash: false, online: false, pass: true });
    expect(anyPayMethod(m)).toBe(true);
    expect(anyPayMethod(payMethodsFor({ price: null, payLink: null, hasPass: false }))).toBe(false);
  });

  it("ключ способа проверяется", () => {
    expect(isClassPayMethod("CASH")).toBe(true);
    expect(isClassPayMethod("cash")).toBe(false);
  });
});

describe("кто принимает наличные", () => {
  const booking = { status: "BOOKED" as const, payMethod: "CASH" as const, paidAt: null };
  const slot = { status: "SCHEDULED" as const };

  it("носитель права и инструктор занятия — да, посторонний — нет", () => {
    expect(cashAcceptAllowed(booking, slot, { canSell: true, managesSlot: false }).ok).toBe(true);
    expect(cashAcceptAllowed(booking, slot, { canSell: false, managesSlot: true }).ok).toBe(true);
    const no = cashAcceptAllowed(booking, slot, { canSell: false, managesSlot: false });
    expect(no).toEqual({ ok: false, reason: "forbidden" });
  });

  it("дважды не принимают, отменённое не принимают", () => {
    expect(cashAcceptAllowed({ ...booking, paidAt: new Date() }, slot, { canSell: true, managesSlot: false })).toEqual({
      ok: false,
      reason: "already_paid",
    });
    expect(cashAcceptAllowed({ ...booking, status: "CANCELLED" }, slot, { canSell: true, managesSlot: false })).toEqual({
      ok: false,
      reason: "booking_cancelled",
    });
    expect(cashAcceptAllowed(booking, { status: "CANCELLED" }, { canSell: true, managesSlot: false })).toEqual({
      ok: false,
      reason: "slot_cancelled",
    });
  });

  it("у онлайна и абонемента кнопки наличных нет: у факта один автор", () => {
    expect(cashAcceptAllowed({ ...booking, payMethod: "ONLINE" }, slot, { canSell: true, managesSlot: false })).toEqual({
      ok: false,
      reason: "not_cash",
    });
    expect(cashAcceptAllowed({ ...booking, payMethod: "PASS" }, slot, { canSell: true, managesSlot: false })).toEqual({
      ok: false,
      reason: "not_cash",
    });
    expect(cashAcceptAllowed({ ...booking, payMethod: null }, slot, { canSell: true, managesSlot: false })).toEqual({
      ok: false,
      reason: "not_cash",
    });
  });

  it("приход отмечен, а деньги ещё нет — наличные принимают (это разные факты)", () => {
    expect(cashAcceptAllowed({ ...booking, status: "ATTENDED" }, slot, { canSell: true, managesSlot: false }).ok).toBe(true);
  });
});

describe("состояние оплаты", () => {
  it("шесть состояний и ни одного лишнего", () => {
    expect(paymentState({ status: "BOOKED", payMethod: null, paidAt: null })).toBe("none");
    expect(paymentState({ status: "BOOKED", payMethod: "CASH", paidAt: null })).toBe("awaiting_cash");
    expect(paymentState({ status: "BOOKED", payMethod: "ONLINE", paidAt: null })).toBe("awaiting_online");
    expect(paymentState({ status: "BOOKED", payMethod: "CASH", paidAt: new Date() })).toBe("paid_cash");
    expect(paymentState({ status: "BOOKED", payMethod: "ONLINE", paidAt: new Date() })).toBe("paid_online");
    expect(paymentState({ status: "BOOKED", payMethod: "PASS", paidAt: null })).toBe("pass");
  });

  it("абонемент считается оплаченным: посещение списано", () => {
    expect(isPaid({ status: "BOOKED", payMethod: "PASS", paidAt: null })).toBe(true);
    expect(isPaid({ status: "BOOKED", payMethod: "CASH", paidAt: null })).toBe(false);
  });
});

describe("сумма чека", () => {
  it("платим снимок, а подешевевшую цену — по новой", () => {
    expect(chargeAmount(25, 30)).toBe(25);
    expect(chargeAmount(25, 20)).toBe(20);
  });
});

describe("слова оплаты записи", () => {
  const dir = new URL("../messages/", import.meta.url).pathname;
  const locales = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.replace(/\.json$/, ""));
  const read = (locale: string) => JSON.parse(readFileSync(`${dir}${locale}.json`, "utf8"));

  /** Коды, которыми действие отвечает человеку у двери. */
  const ERRORS = [
    "unauth",
    "forbidden",
    "not_found",
    "already_paid",
    "booking_cancelled",
    "slot_cancelled",
    "not_cash",
    "price_not_public",
    "sale_failed",
  ] as const;
  const STATES = ["awaiting_cash", "awaiting_online", "paid_cash", "paid_online", "pass"] as const;

  it("у каждого отказа и каждого состояния есть слова во всех языках", () => {
    for (const locale of locales) {
      const pay = read(locale)?.classes?.pay ?? {};
      for (const code of ERRORS) {
        expect(typeof pay?.error?.[code], `${locale}: отказ ${code}`).toBe("string");
      }
      for (const state of STATES) {
        expect(typeof pay?.state?.[state], `${locale}: состояние ${state}`).toBe("string");
      }
    }
  });

  it("у студии свои слова на то же состояние: «ваше место» ей читать незачем", () => {
    for (const locale of locales) {
      const staff = read(locale)?.cabinetClasses?.pay?.staff ?? {};
      for (const state of STATES) {
        expect(typeof staff[state], `${locale}: слова студии о ${state}`).toBe("string");
      }
    }
  });

  it("у чека, подтверждённого службой, свои слова во всех языках", () => {
    for (const locale of locales) {
      for (const area of ["receipt", "cabinetSales"] as const) {
        expect(typeof read(locale)?.[area]?.serviceConfirmed, `${locale}: ${area}.serviceConfirmed`).toBe("string");
      }
    }
  });

  it("слов для исчезнувших состояний нет", () => {
    const states = read("en")?.classes?.pay?.state ?? {};
    for (const key of Object.keys(states)) {
      expect(STATES as readonly string[], `лишнее состояние ${key}`).toContain(key);
    }
  });
});
