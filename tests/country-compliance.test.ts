/**
 * Страновые профили и соответствие (ТЗ WPP 17, слайс EP).
 *
 * Главное, что держит этот тест: **соответствие ничего не гасит**. Оно возвращает список
 * того, чего не хватает, и ни одно состояние не превращается в запрет — продажу в страну
 * гасит только экспортный блок EG. Второе: пустое поле профиля значит «не знаем», а не
 * ноль (правило BD), и отсутствие профиля не читается как «всё в порядке».
 */
import { describe, expect, it } from "vitest";
import {
  actionableItems,
  checkCountryCompliance,
  hasGaps,
  type ComplianceProfile,
  type ComplianceSubject,
} from "@/lib/country/compliance";
import { parseHsCode, rulesChanged, validateCountryProfile, type CountryProfileData } from "@/lib/country/profile";
import { CERT_MARKS, REQUIRABLE_MARKS, certMarkLabel } from "@/lib/country/marks";

const NOW = new Date("2026-12-08T10:00:00.000Z");

const profile = (over: Partial<ComplianceProfile> = {}): ComplianceProfile => ({
  country: "DE",
  active: true,
  requiredMarks: [],
  requiredLanguages: [],
  requiresHsCode: false,
  requiresOrigin: false,
  minReturnDays: null,
  minWarrantyMonths: null,
  cryptoRestricted: false,
  note: null,
  reviewedOn: new Date("2026-12-01T00:00:00.000Z"),
  ...over,
});

const subject = (over: Partial<ComplianceSubject> = {}): ComplianceSubject => ({
  language: "de",
  hsCode: "090210",
  originCountry: "CN",
  certificates: [],
  taxPercent: 19,
  taxRegime: "VAT",
  returnDays: 30,
  warrantyMonths: 24,
  ...over,
});

describe("country profile input", () => {
  it("takes a country and the marks of the registry", () => {
    const r = validateCountryProfile({
      country: "de",
      active: true,
      requiredMarks: ["CE", "CE", "UKCA"],
      requiredLanguages: ["de"],
      requiresHsCode: "on",
      minReturnDays: "14",
      minWarrantyMonths: "24",
      unitSystem: "METRIC",
      note: " check labelling ",
      reviewedOn: "2026-12-01",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.country).toBe("DE");
    expect(r.data.requiredMarks).toEqual(["CE", "UKCA"]);
    expect(r.data.requiresHsCode).toBe(true);
    expect(r.data.requiresOrigin).toBe(false);
    expect(r.data.minReturnDays).toBe(14);
    expect(r.data.note).toBe("check labelling");
    expect(r.data.reviewedOn?.toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });

  it("refuses an unknown country, mark, language and a zero minimum", () => {
    expect(validateCountryProfile({ country: "XX" })).toMatchObject({ reason: "country_invalid" });
    expect(validateCountryProfile({ country: "DE", requiredMarks: ["other"] })).toMatchObject({ reason: "mark_invalid" });
    expect(validateCountryProfile({ country: "DE", requiredLanguages: ["xx"] })).toMatchObject({
      reason: "language_invalid",
    });
    // Ноль минимумом не является: он объявлял бы, что страна срока не даёт вовсе.
    expect(validateCountryProfile({ country: "DE", minReturnDays: "0" })).toMatchObject({ reason: "return_invalid" });
    expect(validateCountryProfile({ country: "DE", minWarrantyMonths: "0" })).toMatchObject({
      reason: "warranty_invalid",
    });
    expect(validateCountryProfile({ country: "DE", reviewedOn: "01.12.2026" })).toMatchObject({
      reason: "reviewed_invalid",
    });
  });

  it("empty number means unknown, not zero", () => {
    const r = validateCountryProfile({ country: "DE", minReturnDays: "", minWarrantyMonths: " " });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.minReturnDays).toBeNull();
    expect(r.data.minWarrantyMonths).toBeNull();
  });

  it("'other' is not a platform requirement", () => {
    expect(CERT_MARKS).toContain("other");
    expect(REQUIRABLE_MARKS).not.toContain("other");
    expect(certMarkLabel("other", "ГОСТ Р")).toBe("ГОСТ Р");
    expect(certMarkLabel("CE", null)).toBe("CE");
  });
});

describe("rules changed", () => {
  const base: CountryProfileData = {
    country: "DE",
    active: true,
    requiredMarks: ["CE"],
    requiredLanguages: ["de"],
    requiresHsCode: true,
    requiresOrigin: false,
    minReturnDays: 14,
    minWarrantyMonths: 24,
    unitSystem: "METRIC",
    cryptoRestricted: false,
    note: null,
    reviewedOn: null,
    reviewedNote: null,
  };

  it("a note, the unit system and the review stamp are not requirements", () => {
    expect(rulesChanged(base, { ...base, note: "hello", unitSystem: "IMPERIAL", reviewedOn: NOW })).toBe(false);
  });

  it("a new mark, a new language and a changed minimum are", () => {
    expect(rulesChanged(base, { ...base, requiredMarks: ["CE", "UKCA"] })).toBe(true);
    expect(rulesChanged(base, { ...base, requiredLanguages: [] })).toBe(true);
    expect(rulesChanged(base, { ...base, minReturnDays: 30 })).toBe(true);
    expect(rulesChanged(base, { ...base, active: false })).toBe(true);
  });

  it("a brand new active profile counts as a change", () => {
    expect(rulesChanged(null, base)).toBe(true);
    expect(rulesChanged(null, { ...base, active: false })).toBe(false);
  });
});

describe("hs code", () => {
  it("takes six digits, with spaces and dots", () => {
    expect(parseHsCode("0902.10")).toEqual({ ok: true, value: "090210" });
    expect(parseHsCode(" 090210 ")).toEqual({ ok: true, value: "090210" });
    expect(parseHsCode("")).toEqual({ ok: true, value: null });
  });

  it("refuses national extensions and letters", () => {
    expect(parseHsCode("0902100000")).toEqual({ ok: false });
    expect(parseHsCode("09021A")).toEqual({ ok: false });
  });
});

describe("compliance", () => {
  it("no profile is not 'all good'", () => {
    const r = checkCountryCompliance({ profile: null, subject: subject(), country: "DE", now: NOW });
    expect(r.items.map((i) => i.code)).toEqual(["no_profile"]);
    // И задачей это не становится: продавцу по такому пункту делать нечего.
    expect(actionableItems(r)).toEqual([]);
    expect(hasGaps(r)).toBe(false);
  });

  it("an inactive profile says so and checks nothing else", () => {
    const r = checkCountryCompliance({
      profile: profile({ active: false }),
      subject: subject({ hsCode: null }),
      country: "DE",
      now: NOW,
    });
    expect(r.items.map((i) => i.code)).toEqual(["profile_inactive"]);
  });

  it("a complete passport in a reviewed country has nothing missing", () => {
    const r = checkCountryCompliance({ profile: profile(), subject: subject(), country: "DE", now: NOW });
    expect(r.items).toEqual([]);
  });

  it("names the missing mark, code, origin and language", () => {
    const r = checkCountryCompliance({
      profile: profile({ requiredMarks: ["CE"], requiredLanguages: ["de"], requiresHsCode: true, requiresOrigin: true }),
      subject: subject({ language: "en", hsCode: null, originCountry: null }),
      country: "DE",
      now: NOW,
    });
    expect(r.items.map((i) => i.code)).toEqual(["mark_missing", "hs_code_missing", "origin_missing", "language_missing"]);
    expect(r.items[0].mark).toBe("CE");
    expect(r.items[3].language).toBe("de");
    expect(hasGaps(r)).toBe(true);
  });

  it("an expired mark is not a missing mark", () => {
    const r = checkCountryCompliance({
      profile: profile({ requiredMarks: ["CE"] }),
      subject: subject({ certificates: [{ mark: "CE", markCustom: null, countries: [], expiresOn: "2026-01-01" }] }),
      country: "DE",
      now: NOW,
    });
    expect(r.items.map((i) => i.code)).toEqual(["mark_expired"]);
  });

  it("a certificate without countries covers all of them; one with countries covers only those", () => {
    const all = checkCountryCompliance({
      profile: profile({ requiredMarks: ["CE"] }),
      subject: subject({ certificates: [{ mark: "CE", markCustom: null, countries: [], expiresOn: null }] }),
      country: "DE",
      now: NOW,
    });
    expect(all.items).toEqual([]);
    const other = checkCountryCompliance({
      profile: profile({ requiredMarks: ["CE"] }),
      subject: subject({ certificates: [{ mark: "CE", markCustom: null, countries: ["FR"], expiresOn: null }] }),
      country: "DE",
      now: NOW,
    });
    expect(other.items.map((i) => i.code)).toEqual(["mark_missing"]);
  });

  it("a non-payer is not asked for a tax rate", () => {
    const payer = checkCountryCompliance({
      profile: profile(),
      subject: subject({ taxPercent: null }),
      country: "DE",
      now: NOW,
    });
    expect(payer.items.map((i) => i.code)).toEqual(["tax_rate_missing"]);
    const notPayer = checkCountryCompliance({
      profile: profile(),
      subject: subject({ taxPercent: null, taxRegime: "NOT_VAT" }),
      country: "DE",
      now: NOW,
    });
    expect(notPayer.items).toEqual([]);
  });

  it("compares the legal minimums for return and warranty", () => {
    const r = checkCountryCompliance({
      profile: profile({ minReturnDays: 14, minWarrantyMonths: 24 }),
      subject: subject({ returnDays: 7, warrantyMonths: 12 }),
      country: "DE",
      now: NOW,
    });
    expect(r.items.map((i) => i.code)).toEqual(["return_below_min", "warranty_below_min"]);
    expect(r.items[0].days).toBe(14);
    expect(r.items[1].months).toBe(24);
  });

  it("unknown minimums ask for nothing", () => {
    const r = checkCountryCompliance({
      profile: profile(),
      subject: subject({ returnDays: null, warrantyMonths: null }),
      country: "DE",
      now: NOW,
    });
    expect(r.items).toEqual([]);
  });

  it("an unreviewed profile and restricted crypto are warnings, not work", () => {
    const r = checkCountryCompliance({
      profile: profile({ reviewedOn: null, cryptoRestricted: true }),
      subject: subject(),
      country: "DE",
      now: NOW,
    });
    expect(r.items.map((i) => i.code)).toEqual(["crypto_restricted", "profile_unreviewed"]);
    expect(r.reviewed).toBe(false);
    expect(actionableItems(r)).toEqual([]);
  });
});
