/**
 * Запрещённые и ограниченные группы (ТЗ WPP 12.4), слайс EH.
 *
 * Правила чистые, поэтому проверяются без сервера: уровень группы, калитка лицензии,
 * возрастной порог и подтверждение. Плюс граница слов: у каждой группы есть подпись —
 * иначе плитка в форме и строка покупателю вышли бы ключом (болезнь DG и DJ).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  RESTRICTIONS,
  RESTRICTION_KEYS,
  ageConfirmed,
  ageThreshold,
  bannedAmong,
  cleanRestrictions,
  hasBanned,
  licenseHoldFor,
  licensedAmong,
  needsSellerLicense,
  parseConfirmedAge,
  restrictionSpec,
  restrictionsOfLevel,
} from "@/lib/products/restrictions";
import { STRIKE_THRESHOLD, strikeTotal } from "@/lib/compliance/strikes";
import { offerVisible } from "@/lib/products/offers-rules";

describe("реестр групп", () => {
  it("ТЗ называет четыре запрещённые и три ограниченные", () => {
    expect(restrictionsOfLevel("banned").map((r) => r.key)).toEqual([
      "weapons",
      "drugs",
      "counterfeit",
      "hazardous",
    ]);
    expect(restrictionsOfLevel("restricted").map((r) => r.key)).toEqual(["alcohol", "tobacco", "medicine"]);
  });

  it("запрещённая группа лицензией и возрастом не лечится", () => {
    for (const spec of restrictionsOfLevel("banned")) {
      expect(spec.license, spec.key).toBe(false);
      expect(spec.minAge, spec.key).toBeNull();
    }
  });

  it("каждая ограниченная требует лицензии продавца", () => {
    for (const spec of restrictionsOfLevel("restricted")) {
      expect(spec.license, spec.key).toBe(true);
    }
  });

  it("у каждой группы есть слова на английском", () => {
    const en = JSON.parse(readFileSync(join(process.cwd(), "messages/en.json"), "utf8"));
    for (const key of RESTRICTION_KEYS) {
      expect(en.products?.restrictions?.key?.[key], key).toBeTruthy();
    }
    // И у каждой подписи реестра есть ключ: слова для исчезнувшей группы — мусор.
    for (const key of Object.keys(en.products.restrictions.key)) {
      expect(RESTRICTION_KEYS, key).toContain(key);
    }
  });
});

describe("разбор набора", () => {
  it("выдуманный ключ отбрасывается, порядок — реестра, повторов нет", () => {
    expect(cleanRestrictions(["medicine", "weapons", "medicine", "nope"])).toEqual(["weapons", "medicine"]);
    expect(cleanRestrictions("alcohol")).toEqual(["alcohol"]);
    expect(cleanRestrictions(null)).toEqual([]);
    expect(cleanRestrictions(42)).toEqual([]);
  });

  it("уровни различаются по набору, а не по догадке", () => {
    expect(hasBanned(["alcohol"])).toBe(false);
    expect(hasBanned(["alcohol", "drugs"])).toBe(true);
    expect(bannedAmong(["alcohol", "drugs", "weapons"])).toEqual(["drugs", "weapons"]);
    expect(needsSellerLicense(["weapons"])).toBe(false);
    expect(licensedAmong(["weapons", "tobacco"])).toEqual(["tobacco"]);
    expect(restrictionSpec("nope")).toBeNull();
  });
});

describe("лицензия продавца", () => {
  it("без ограниченной группы свёртки нет вовсе", () => {
    expect(licenseHoldFor({ restrictions: [], hasLicenseDoc: false })).toEqual({ hold: false, reason: null });
    expect(licenseHoldFor({ restrictions: ["weapons"], hasLicenseDoc: false })).toEqual({ hold: false, reason: null });
  });

  it("ограниченная группа без бумаги гасит торговлю, с бумагой — нет", () => {
    expect(licenseHoldFor({ restrictions: ["alcohol"], hasLicenseDoc: false })).toEqual({
      hold: true,
      reason: "no_license",
    });
    expect(licenseHoldFor({ restrictions: ["alcohol"], hasLicenseDoc: true })).toEqual({ hold: false, reason: null });
  });

  it("четвёртая свёртка действительно гасит предложение", () => {
    const company = { status: "APPROVED" as const, suspendedAt: null, deletedAt: null };
    const product = { publishedAt: new Date(), suspendedAt: null, deletedAt: null, mergedIntoId: null };
    const base = { status: "ACTIVE" as const, recallHoldAt: null, accessRevokedAt: null, exportHoldAt: null };
    expect(offerVisible({ ...base, licenseHoldAt: null }, company, product)).toBe(true);
    expect(offerVisible({ ...base, licenseHoldAt: new Date() }, company, product)).toBe(false);
  });
});

describe("возрастная заслонка", () => {
  it("порог — наибольший из групп и заявления производителя", () => {
    expect(ageThreshold([], null)).toBeNull();
    expect(ageThreshold(["medicine"], null)).toBeNull();
    expect(ageThreshold(["alcohol"], null)).toBe(18);
    // Заявление производителя (EG) сильнее общего минимума.
    expect(ageThreshold(["alcohol"], 21)).toBe(21);
    expect(ageThreshold(["alcohol"], 16)).toBe(18);
    // Ноль порогом не является: он читался бы как «возраст проверен и он любой».
    expect(ageThreshold([], 0)).toBeNull();
  });

  it("подтверждение 18+ не снимает заслонку 21+", () => {
    expect(ageConfirmed(null, null)).toBe(true);
    expect(ageConfirmed(18, null)).toBe(false);
    expect(ageConfirmed(18, 18)).toBe(true);
    expect(ageConfirmed(21, 18)).toBe(false);
    expect(ageConfirmed(21, 21)).toBe(true);
  });

  it("мусор в cookie читается как «не подтверждён»", () => {
    expect(parseConfirmedAge("18")).toBe(18);
    expect(parseConfirmedAge(" 18 ")).toBeNull();
    expect(parseConfirmedAge("18.5")).toBeNull();
    expect(parseConfirmedAge("999")).toBeNull();
    expect(parseConfirmedAge("0")).toBeNull();
    expect(parseConfirmedAge(undefined)).toBeNull();
  });
});

describe("повторные нарушения", () => {
  it("порог считается по сумме снятых объектов, а не по одному виду", () => {
    expect(strikeTotal(0, 0)).toEqual({ products: 0, points: 0, total: 0, overThreshold: false });
    expect(strikeTotal(2, 0).overThreshold).toBe(false);
    expect(strikeTotal(2, 1).overThreshold).toBe(true);
    expect(strikeTotal(STRIKE_THRESHOLD, 0).overThreshold).toBe(true);
  });
});

describe("реестр не раздваивается", () => {
  it("ключи реестра и список `RESTRICTION_KEYS` — одно и то же", () => {
    expect(RESTRICTION_KEYS).toEqual(RESTRICTIONS.map((r) => r.key));
  });
});
