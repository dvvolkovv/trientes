import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import { BOOKKEEPING_KINDS, RECEIPT_FIELDS, VAT_FILINGS } from "@/lib/tax/country-tax";
import { BUSINESS_ACTIVITIES } from "@/lib/modules/registry";
import { TAX_REGIMES } from "@/lib/tax/vat";

/**
 * Граница слов налогового профиля (слайс HA). Экран печатает `t(\`tax.receiptField.${key}\`)`
 * по данным реестра, и забытый ключ вышел бы на экран как `MISSING_MESSAGE` ровно там, где
 * администратор заполняет профиль страны (дефекты DG, DJ, BF).
 */
const admin = (en as Record<string, any>).admin.countryProfiles.tax;
const seller = (en as Record<string, any>).business.tax.profile;

describe("слова налоговой части профиля", () => {
  it("у каждого поля чека есть подпись у администратора", () => {
    for (const key of RECEIPT_FIELDS) expect(admin.receiptField[key], key).toBeTruthy();
    expect(Object.keys(admin.receiptField).sort()).toEqual([...RECEIPT_FIELDS].sort());
  });

  it("у каждого вида учёта и периода — подпись у администратора и у продавца", () => {
    for (const key of BOOKKEEPING_KINDS) {
      expect(admin.bookkeepingKind[key], key).toBeTruthy();
      expect(seller.bookkeepingKind[key], key).toBeTruthy();
    }
    for (const key of VAT_FILINGS) {
      expect(admin.filing[key], key).toBeTruthy();
      expect(seller.filingPeriod[key], key).toBeTruthy();
    }
  });

  it("у каждого вида деятельности — подпись в обоих местах", () => {
    for (const key of BUSINESS_ACTIVITIES) {
      expect(admin.activity[key], key).toBeTruthy();
      expect(seller.activity[key], key).toBeTruthy();
    }
    expect(Object.keys(admin.activity).sort()).toEqual([...BUSINESS_ACTIVITIES].sort());
  });

  it("предлагаемый режим печатается словами того же набора, что выбирает продавец", () => {
    const words = (en as Record<string, any>).business.tax.regime;
    for (const key of TAX_REGIMES) expect(words[key], key).toBeTruthy();
  });

  it("у каждого отказа налоговой части есть слова", () => {
    const errors = (en as Record<string, any>).admin.countryProfiles.error;
    for (const key of [
      "rate_invalid",
      "rate_duplicate",
      "activity_invalid",
      "regime_invalid",
      "currency_invalid",
      "limit_invalid",
      "bookkeeping_invalid",
      "filing_invalid",
      "receipt_field_invalid",
      "tax_reviewed_invalid",
    ]) {
      expect(errors[key], key).toBeTruthy();
    }
  });
});
