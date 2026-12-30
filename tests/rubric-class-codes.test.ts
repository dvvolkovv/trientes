import { describe, expect, it } from "vitest";
import { classificationOf, parseClassCode, productClassification, validateRubricInput } from "@/lib/rubrics/tree";

const row = (id: string, parentId: string | null, gpcCode: string | null, unspscCode: string | null) => ({ id, parentId, gpcCode, unspscCode });
const byId = new Map([
  ["food", row("food", null, "50000000", "50000000")],
  ["tea", row("tea", "food", null, null)],
  ["green", row("green", "tea", "50201700", null)],
  ["drinks", row("drinks", null, null, null)],
  ["water", row("water", "drinks", null, null)],
]);

describe("коды GS1 GPC и UNSPSC (слайс JU)", () => {
  it("разбор: восемь цифр, разделители снимаются, пусто — null, иное — отказ", () => {
    expect(parseClassCode("50 00 00 00")).toBe("50000000");
    expect(parseClassCode("50.20.17.00")).toBe("50201700");
    expect(parseClassCode("")).toBeNull();
    expect(parseClassCode(undefined)).toBeNull();
    expect(parseClassCode("5000")).toBe(false);
    expect(parseClassCode("00000000")).toBe(false);
    expect(parseClassCode("5000000a")).toBe(false);
  });

  it("код берётся ближайший вверх по дереву, и источник назван", () => {
    expect(classificationOf("tea", byId)).toEqual({ gpc: "50000000", gpcFrom: "food", unspsc: "50000000", unspscFrom: "food" });
    expect(classificationOf("green", byId)).toEqual({ gpc: "50201700", gpcFrom: "green", unspsc: "50000000", unspscFrom: "food" });
    expect(classificationOf("water", byId)).toEqual({ gpc: null, gpcFrom: null, unspsc: null, unspscFrom: null });
    expect(classificationOf(null, byId).gpc).toBeNull();
  });

  it("вид даёт код, только если он один и под этим направлением", () => {
    expect(productClassification("tea", ["green"], byId).gpc).toBe("50201700");
    expect(productClassification("tea", ["green", "x"], byId).gpc).toBe("50000000");
    expect(productClassification("water", ["green"], byId).gpc).toBeNull();
  });

  it("у ветки услуг GPC не принимается, негодный код — отказ словами", () => {
    const base = { slug: "spa", level: "SECTION", names: { en: "Spa" } };
    const svc = validateRubricInput({ ...base, branch: "SERVICES", gpcCode: "50000000", unspscCode: "85000000" });
    expect(svc.ok && svc.data.gpcCode).toBeNull();
    expect(svc.ok && svc.data.unspscCode).toBe("85000000");
    expect(validateRubricInput({ ...base, branch: "GOODS", gpcCode: "12" })).toEqual({ ok: false, reason: "gpc_invalid" });
    expect(validateRubricInput({ ...base, branch: "GOODS", unspscCode: "12" })).toEqual({ ok: false, reason: "unspsc_invalid" });
  });
});
