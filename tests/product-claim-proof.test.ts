import { describe, expect, it } from "vitest";
import { checkBrandDomain, parseClaimProof } from "@/lib/products/claim-proof";
import { subjectDomain } from "@/lib/claims/domain-subject";

/**
 * Доказательства прав на бренд (ТЗ 13А.3, слайс FC).
 * Спека `docs/superpowers/specs/2026-12-09-wpp-brand-rights-proof-design.md`.
 */
describe("parseClaimProof", () => {
  const words = "Мы производим этот товар с 2019 года";

  it("слова обязательны и ограничены по длине", () => {
    expect(parseClaimProof({ evidence: "коротко" })).toEqual({ ok: false, reason: "evidence_required" });
    expect(parseClaimProof({ evidence: "x".repeat(2001) })).toEqual({
      ok: false,
      reason: "evidence_too_long",
    });
  });

  it("принимает одни слова: формального доказательства не требуем", () => {
    const res = parseClaimProof({ evidence: words });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.trademarkNumber).toBeNull();
      expect(res.value.brandDomain).toBeNull();
    }
  });

  it("номер знака и ведомство — вместе или никак", () => {
    expect(parseClaimProof({ evidence: words, trademarkNumber: "018123456" })).toEqual({
      ok: false,
      reason: "trademark_office_required",
    });
    expect(parseClaimProof({ evidence: words, trademarkOffice: "EUIPO" })).toEqual({
      ok: false,
      reason: "trademark_number_required",
    });
    const res = parseClaimProof({ evidence: words, trademarkNumber: " 018 123 456 ", trademarkOffice: "EUIPO" });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.trademarkNumber).toBe("018 123 456");
      expect(res.value.trademarkOffice).toBe("EUIPO");
    }
  });

  it("номера со ссылкой не бывает: текст выходит с нашего домена", () => {
    expect(
      parseClaimProof({ evidence: words, trademarkNumber: "https://evil.example", trademarkOffice: "EUIPO" }),
    ).toEqual({ ok: false, reason: "trademark_invalid" });
  });

  it("ссылка на реестр — полный адрес https, и парсером, а не началом строки", () => {
    for (const bad of ["euipo.europa.eu/018", "http://euipo.europa.eu/018", "javascript:alert(1)"]) {
      expect(parseClaimProof({ evidence: words, trademarkUrl: bad })).toEqual({
        ok: false,
        reason: "trademark_url_invalid",
      });
    }
    // Логин на чужом хосте: регулярка «начинается на https://euipo…» приняла бы.
    const sneaky = parseClaimProof({
      evidence: words,
      trademarkUrl: "https://euipo.europa.eu@evil.example/x",
    });
    expect(sneaky.ok).toBe(true);
    if (sneaky.ok) {
      // Адрес принят как адрес, но хост у него чужой — это видно модератору, а
      // не прячется: проверяет он, а не мы.
      expect(new URL(sneaky.value.trademarkUrl as string).hostname).toBe("evil.example");
    }
  });

  it("домен принимается полным адресом и приводится к хосту без www", () => {
    const res = parseClaimProof({ evidence: words, brandDomain: "https://WWW.Brand.Example/about" });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.brandDomain).toBe("brand.example");
    expect(parseClaimProof({ evidence: words, brandDomain: "не домен" })).toEqual({
      ok: false,
      reason: "brand_domain_invalid",
    });
  });
});

describe("checkBrandDomain", () => {
  it("домена в заявке нет — сверять нечего", () => {
    expect(checkBrandDomain(null, "https://brand.example")).toEqual({ kind: "no_claim_domain" });
  });

  it("в паспорте нет сайта бренда — это не расхождение", () => {
    expect(checkBrandDomain("brand.example", null)).toEqual({
      kind: "no_passport_domain",
      claimed: "brand.example",
    });
  });

  it("расхождение называется расхождением, а не отказом", () => {
    expect(checkBrandDomain("other.example", "https://brand.example")).toEqual({
      kind: "mismatch",
      claimed: "other.example",
      passport: "brand.example",
    });
  });

  it("равенство, родитель и поддомен различаются словами", () => {
    expect(checkBrandDomain("brand.example", "https://brand.example")).toMatchObject({
      kind: "match",
      match: "EXACT",
    });
    expect(checkBrandDomain("brand.example", "https://shop.brand.example")).toMatchObject({
      kind: "match",
      match: "PARENT",
    });
    expect(checkBrandDomain("shop.brand.example", "https://brand.example")).toMatchObject({
      kind: "match",
      match: "SUBDOMAIN",
    });
  });
});

describe("паспорт как объект двери «письмо с домена»", () => {
  it("домен объекта — сайт бренда самого паспорта", () => {
    expect(subjectDomain({ kind: "PRODUCT", brandWebsite: "https://brand.example/about" })).toBe(
      "brand.example",
    );
    expect(subjectDomain({ kind: "PRODUCT", brandWebsite: null })).toBeNull();
    // Домен паспорта — наше поле (`brandWebsite`, слайс ET), и мусор в нём
    // объектом двери не делает: доказательство должно быть сверено с доменом.
    expect(subjectDomain({ kind: "PRODUCT", brandWebsite: "бренд" })).toBeNull();
  });
});
