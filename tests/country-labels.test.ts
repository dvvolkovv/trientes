/**
 * Подписи страновых правил (слайс EP). Граница той же природы, что
 * `automation-event-labels` (EO) и `product-edit-labels` (DY): у каждого кода, который
 * выходит на экран, обязана быть фраза во **всех** двенадцати языках, иначе экран
 * печатает ключ — болезнь, уже ловленная в DG (единицы), DJ (причина) и BF (`TASK_CREATED`).
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { SUPPORTED_LOCALES } from "@/lib/locales";
import { CERT_MARKS } from "@/lib/country/marks";
import { UNIT_SYSTEMS } from "@/lib/country/profile";

const COMPLIANCE_CODES = [
  "no_profile",
  "profile_inactive",
  "profile_unreviewed",
  "hs_code_missing",
  "origin_missing",
  "mark_missing",
  "mark_expired",
  "language_missing",
  "tax_rate_missing",
  "return_below_min",
  "warranty_below_min",
  "crypto_restricted",
] as const;

function tree(locale: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8"));
}

function lookup(node: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce<unknown>((n, k) => (n && typeof n === "object" ? (n as Record<string, unknown>)[k] : undefined), node);
}

describe("страновые правила: слова", () => {
  it("у каждого кода соответствия есть фраза во всех языках", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const t = tree(locale);
      for (const code of COMPLIANCE_CODES) {
        expect(typeof lookup(t, `compliance.item.${code}`), `${locale} → ${code}`).toBe("string");
      }
      // Пункты задачи — короткими словами: их читает мерчант в своей задаче, и код
      // вместо фразы там был бы той же болезнью, что `TASK_CREATED` в BF.
      for (const code of COMPLIANCE_CODES) {
        const gap = lookup(t, `compliance.gap.${code}`);
        if (["no_profile", "profile_inactive", "profile_unreviewed", "crypto_restricted"].includes(code)) {
          // Предупреждения задачей не становятся (`actionableItems`), слов им не нужно.
          expect(gap, `${locale} → gap.${code}`).toBeUndefined();
          continue;
        }
        expect(typeof gap, `${locale} → gap.${code}`).toBe("string");
      }
      for (const key of ["heading", "hint", "allGood", "disclaimer", "task.title", "task.details"]) {
        expect(typeof lookup(t, `compliance.${key}`), `${locale} → ${key}`).toBe("string");
      }
    }
  });

  it("кодов, исчезнувших из правила, в переводах нет", () => {
    const en = tree("en");
    const items = lookup(en, "compliance.item") as Record<string, unknown>;
    expect(Object.keys(items).sort()).toEqual([...COMPLIANCE_CODES].sort());
  });

  it("у системы единиц есть подпись, а у знака — нет, и это намеренно", () => {
    const en = tree("en");
    for (const u of UNIT_SYSTEMS) {
      expect(typeof lookup(en, `admin.countryProfiles.unit.${u}`), u).toBe("string");
    }
    // Знаки — имена собственные (`CE`, `UKCA`): они печатаются как есть, без перевода,
    // и строк под них в словаре быть не должно (решение EP).
    for (const m of CERT_MARKS.filter((x) => x !== "other")) {
      expect(lookup(en, `admin.countryProfiles.mark.${m}`), m).toBeUndefined();
    }
  });

  it("у каждого кода отказа профиля есть слова", () => {
    const en = tree("en");
    const src = readFileSync(join(process.cwd(), "src/lib/country/profile.ts"), "utf8");
    const codes = [...src.matchAll(/reason: "([a-z_]+)"/g)].map((m) => m[1]);
    expect(codes.length).toBeGreaterThan(5);
    for (const code of new Set(codes)) {
      expect(typeof lookup(en, `admin.countryProfiles.error.${code}`), code).toBe("string");
    }
  });

  it("у новых полей паспорта есть подписи истории и формы", () => {
    const en = tree("en");
    for (const f of ["hsCode", "originCountry"]) {
      expect(typeof lookup(en, `cabinetProducts.field.${f}`), f).toBe("string");
    }
    for (const f of ["hs_code_invalid", "origin_invalid", "cert_invalid"]) {
      expect(typeof lookup(en, `cabinetProducts.error.${f}`), f).toBe("string");
    }
  });

  it("локалей ровно столько, сколько объявлено", () => {
    const files = readdirSync(join(process.cwd(), "messages")).filter((f) => f.endsWith(".json"));
    expect(files.length).toBe(SUPPORTED_LOCALES.length);
  });
});
