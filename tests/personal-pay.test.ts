import { describe, expect, it } from "vitest";
import {
  personalCodeRequired,
  planPersonalPayLink,
  personalPayPageUrl,
  widgetSnippet,
} from "@/lib/pay-link/personal";
import { PERSONAL_PAY_ERRORS } from "@/components/cabinet/personal-pay-section";
import en from "../messages/en.json";

const now = new Date("2026-12-21T12:00:00Z");
const fresh = new Date(now.getTime() - 60_000);
const stale = new Date(now.getTime() - 60 * 60_000);
const next = { linkId: "pl_8f2b19ac4de", merchantId: "m_a71" };
const guard = { factor: { enrolled: true, mfaAt: fresh }, pendingChange: false };

describe("личный приём платежей — правило", () => {
  it("требует свежий вход раньше всего остального", () => {
    expect(
      planPersonalPayLink({ current: null, next, now, freshLoginAt: stale, codeOk: true, takenElsewhere: false, ...guard }),
    ).toEqual({ kind: "deny", reason: "stale_login" });
  });

  it("требует код всегда, в том числе при первой установке", () => {
    expect(personalCodeRequired()).toBe(true);
    expect(
      planPersonalPayLink({ current: null, next, now, freshLoginAt: fresh, codeOk: false, takenElsewhere: false, ...guard }),
    ).toEqual({ kind: "deny", reason: "code_required" });
  });

  it("ставит первую ссылку", () => {
    expect(
      planPersonalPayLink({ current: null, next, now, freshLoginAt: fresh, codeOk: true, takenElsewhere: false, ...guard }),
    ).toEqual({ kind: "install" });
  });

  it("другой магазин — только через проверку, тот же магазин — сразу (слайс IZ)", () => {
    const other = { linkId: "pl_oooooooooo1", merchantId: "m_other" };
    expect(
      planPersonalPayLink({ current: other, next, now, freshLoginAt: fresh, codeOk: true, takenElsewhere: false, ...guard }),
    ).toEqual({ kind: "review" });
    const same = { linkId: "pl_oooooooooo1", merchantId: next.merchantId };
    expect(
      planPersonalPayLink({ current: same, next, now, freshLoginAt: fresh, codeOk: true, takenElsewhere: false, ...guard }),
    ).toEqual({ kind: "replace" });
  });

  it("номер чужой учётки не подключает, и только после кода (В-7)", () => {
    expect(
      planPersonalPayLink({ current: null, next, now, freshLoginAt: fresh, codeOk: true, takenElsewhere: true, ...guard }),
    ).toEqual({ kind: "deny", reason: "link_taken" });
    expect(
      planPersonalPayLink({ current: null, next, now, freshLoginAt: fresh, codeOk: false, takenElsewhere: true, ...guard }),
    ).toEqual({ kind: "deny", reason: "code_required" });
  });

  it("тот же номер сменой не считает", () => {
    expect(
      planPersonalPayLink({ current: next, next, now, freshLoginAt: fresh, codeOk: true, takenElsewhere: false, ...guard }),
    ).toEqual({ kind: "deny", reason: "same_link" });
  });
});

describe("виджет и адрес", () => {
  it("собирает код виджета из номера, а не из чужой разметки", () => {
    const code = widgetSnippet("pl_8f2b19ac4de", "Pay");
    expect(code).toContain("https://pay.trientes.com/widget/v1.js");
    expect(code).toContain('data-trientes-link="pl_8f2b19ac4de"');
    // Ни одного места, куда может попасть чужой HTML: в строке только номер и подпись.
    expect(code.split("\n")).toHaveLength(2);
  });

  it("адрес страницы несёт язык и не несёт токенов", () => {
    expect(personalPayPageUrl("ru")).toMatch(/\/ru\/cabinet\/payments$/);
  });
});

describe("слова отказов", () => {
  it("у каждого известного отказа есть строка перевода", () => {
    const dict = (en as Record<string, any>).personalPay.error as Record<string, string>;
    for (const reason of PERSONAL_PAY_ERRORS) {
      expect(dict[reason], `нет слов у отказа ${reason}`).toBeTruthy();
    }
  });

  it("лишних слов отказа в словаре нет", () => {
    const dict = (en as Record<string, any>).personalPay.error as Record<string, string>;
    for (const key of Object.keys(dict)) {
      if (key === "generic") continue;
      expect(PERSONAL_PAY_ERRORS.has(key), `слова для исчезнувшего отказа ${key}`).toBe(true);
    }
  });
});
