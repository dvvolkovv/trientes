import { describe, expect, it } from "vitest";
import { payCurrencyOf, payStepState } from "@/lib/products/pay-step";
import { wizardSteps } from "@/lib/products/wizard";
import { rateForKind } from "@/lib/tax/country-tax";
import { emptyOfferInitial } from "@/lib/products/offer-defaults";

const link = (unit: string, hidden = false) => ({
  unit,
  coinSymbol: null,
  hiddenAt: hidden ? new Date() : null,
  merchantName: "Shop",
});
const on = ["core", "payments"] as const;

describe("шаг «Оплата»: состояние", () => {
  it("модуль выключен — шага нет", () => {
    expect(payStepState({ modules: ["core"], facts: {}, payLink: null, offer: null, isOwner: true }).kind).toBe("off");
  });
  it("нет ссылки и нет KYB — заблокировано словами", () => {
    expect(payStepState({ modules: [...on], facts: { kybApproved: false }, payLink: null, offer: null, isOwner: true })).toEqual({
      kind: "blocked",
      by: "kyb",
    });
  });
  it("нет ссылки — подключить может только владелец", () => {
    const base = { modules: [...on], facts: { kybApproved: true }, payLink: null, offer: null };
    expect(payStepState({ ...base, isOwner: true })).toEqual({ kind: "none", canConnect: true });
    expect(payStepState({ ...base, isOwner: false })).toEqual({ kind: "none", canConnect: false });
  });
  it("ссылка в той же единице — готово; в другой — несовпадение", () => {
    const base = { modules: [...on], facts: { kybApproved: true }, isOwner: true };
    expect(payStepState({ ...base, payLink: link("usd"), offer: { currency: "USD", priceMode: "FIXED" } }).kind).toBe("ready");
    expect(payStepState({ ...base, payLink: link("usd"), offer: { currency: "EUR", priceMode: "FIXED" } })).toMatchObject({
      kind: "mismatch",
      offerUnit: "EUR",
      linkUnit: "USD",
    });
    expect(payStepState({ ...base, payLink: link("usd"), offer: { currency: "USD", priceMode: "NEGOTIABLE" } }).kind).toBe(
      "no_public_price",
    );
    expect(payStepState({ ...base, payLink: link("usd"), offer: null }).kind).toBe("no_offer");
    expect(payStepState({ ...base, payLink: link("usd", true), offer: null }).kind).toBe("hidden");
  });
  it("валюта ссылки подставляется только фиатом", () => {
    expect(payCurrencyOf(link("usd"))).toBe("USD");
    expect(payCurrencyOf(link("EUR"))).toBe("EUR");
    expect(payCurrencyOf({ unit: "coin", hiddenAt: null })).toBeNull();
    expect(payCurrencyOf(link("usd", true))).toBeNull();
    expect(payCurrencyOf(null)).toBeNull();
  });
});

describe("мастер: шаг «Оплата» после цены", () => {
  const ctx = { mode: "create" as const, own: "mine" as const, kind: "GOODS", canPrice: true, canStock: false, canClasses: false };
  it("есть при включённом модуле и стоит сразу после цены", () => {
    const steps = wizardSteps({ ...ctx, payStep: true });
    expect(steps.indexOf("pay")).toBe(steps.indexOf("offer") + 1);
  });
  it("нет при выключенном модуле", () => {
    expect(wizardSteps({ ...ctx, payStep: false })).not.toContain("pay");
  });
});

describe("ставка из профиля страны по типу позиции", () => {
  const profile = {
    active: true,
    taxRates: [
      { percent: 20, activities: ["goods"] },
      { percent: 10, activities: ["food"] },
      { percent: 13, activities: ["classes"] },
    ],
  } as never;
  it("однозначная — подставляется", () => {
    expect(rateForKind(profile, ["goods"], "GOODS", "VAT")).toBe(20);
    expect(rateForKind(profile, ["classes"], "CLASS", "VAT")).toBe(13);
  });
  it("лавка с вещами и едой — числа нет, выбирает продавец", () => {
    expect(rateForKind(profile, ["goods", "food"], "GOODS", "VAT")).toBeNull();
  });
  it("не плательщик — ставки нет", () => {
    expect(rateForKind(profile, ["goods"], "GOODS", "NOT_VAT")).toBeNull();
    expect(rateForKind(null, ["goods"], "GOODS", "VAT")).toBeNull();
  });
  it("умолчания: политика старше ссылки, ставка ложится строкой", () => {
    const a = emptyOfferInitial({ kind: "GOODS", payCurrency: "USD", taxPercent: 20 });
    expect(a.currency).toBe("USD");
    expect(a.taxPercent).toBe("20");
    expect(emptyOfferInitial({ kind: "GOODS", policy: { currency: "CHF" } as never, payCurrency: "USD" }).currency).toBe("CHF");
    expect(emptyOfferInitial({ kind: "GOODS" }).currency).toBe("EUR");
  });
});
