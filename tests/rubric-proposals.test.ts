import { describe, expect, it } from "vitest";
import { childLevelOf, proposalNameKey, suggestSlug, validateProposal } from "@/lib/rubrics/proposals";

const parent = {
  level: "SECTION" as const,
  archived: false,
  children: [{ names: { en: "Tea", ru: "Чай" } }] as never,
};

describe("предложение ветки", () => {
  it("ключ слияния без регистра, ё и знаков", () => {
    expect(proposalNameKey("  Ферментированный   МЁД! ")).toBe("ферментированныи мед");
    expect(proposalNameKey("Café")).toBe("cafe");
  });
  it("уровень ребёнка", () => {
    expect(childLevelOf("SECTION")).toBe("DIRECTION");
    expect(childLevelOf("DIRECTION")).toBe("STYLE");
    expect(childLevelOf("STYLE")).toBeNull();
  });
  it("отказы словами", () => {
    expect(validateProposal({ name: "а", note: "", parent })).toEqual({ ok: false, reason: "name_short" });
    expect(validateProposal({ name: "мёд", note: "см. https://x.io", parent })).toEqual({ ok: false, reason: "has_link" });
    expect(validateProposal({ name: "чай", note: "", parent })).toEqual({ ok: false, reason: "already_exists" });
    expect(validateProposal({ name: "мёд", note: "", parent: null })).toEqual({ ok: false, reason: "parent_invalid" });
    expect(validateProposal({ name: "мёд", note: "", parent: { ...parent, level: "STYLE" } })).toEqual({
      ok: false,
      reason: "parent_invalid",
    });
    expect(validateProposal({ name: "мёд", note: "", parent: { ...parent, archived: true } })).toEqual({
      ok: false,
      reason: "parent_invalid",
    });
  });
  it("годное предложение", () => {
    const r = validateProposal({ name: " Мёд  с травами ", note: " срок хранения свой ", parent });
    expect(r).toEqual({ ok: true, name: "Мёд с травами", note: "срок хранения свой", key: "мед с травами", level: "DIRECTION" });
  });
  it("ключ адреса годится справочнику", () => {
    expect(suggestSlug("Fermented honey", "food")).toBe("food-fermented-honey");
    expect(suggestSlug("Мёд", "food")).toBe("food-new");
    expect(suggestSlug("x", "food")).toMatch(/^[a-z0-9][a-z0-9-]{1,39}$/);
  });
});
