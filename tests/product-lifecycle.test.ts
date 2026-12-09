import { describe, expect, it } from "vitest";
import {
  canDeclareRecall,
  canSellerClearHold,
  checkReplacement,
  lifecycleActor,
  offerHeldByRecall,
  parseRecall,
  productLifecycle,
} from "@/lib/products/lifecycle";

const base = { suspendedAt: null, recallActiveAt: null, discontinuedAt: null, replacedByProductId: null };
const DAY = new Date("2026-12-06T10:00:00Z");

describe("разбор объявления отзыва", () => {
  it("принимает отзыв по перечисленным партиям", () => {
    const got = parseRecall({ mode: "WITHDRAW", scope: "BATCHES", batches: " L-2411, L-2412 ", reason: "Трещина корпуса", instruction: "Верните в магазин" });
    expect(got).toEqual({
      ok: true,
      // С слайса EZ источник — коды, а строка для печати производная от них.
      value: {
        mode: "WITHDRAW",
        scope: "BATCHES",
        codes: ["L-2411", "L-2412"],
        batches: "L-2411, L-2412",
        reason: "Трещина корпуса",
        instruction: "Верните в магазин",
      },
    });
  });

  it("при «всех выпусках» строка партий не хранится — она противоречила бы области", () => {
    const got = parseRecall({ mode: "BLOCK", scope: "ALL", batches: "L-1", reason: "Дефект", instruction: "Прекратите использование" });
    expect(got.ok && got.value.batches).toBe(null);
  });

  it("партии при области «партии» обязательны", () => {
    expect(parseRecall({ mode: "WITHDRAW", scope: "BATCHES", batches: "  ", reason: "Дефект", instruction: "Верните" }))
      .toEqual({ ok: false, reason: "batches_required" });
  });

  it("причина и инструкция обязательны: отзыв без инструкции оставляет человека с опасной вещью", () => {
    expect(parseRecall({ mode: "WITHDRAW", scope: "ALL", batches: null, reason: "ок", instruction: "Верните" }))
      .toEqual({ ok: false, reason: "reason_required" });
    expect(parseRecall({ mode: "WITHDRAW", scope: "ALL", batches: null, reason: "Дефект", instruction: " " }))
      .toEqual({ ok: false, reason: "instruction_required" });
  });

  it("вид и область из закрытых списков", () => {
    expect(parseRecall({ mode: "SOFT", scope: "ALL", batches: null, reason: "Дефект", instruction: "Верните" }))
      .toEqual({ ok: false, reason: "mode_invalid" });
    expect(parseRecall({ mode: "BLOCK", scope: "SOME", batches: null, reason: "Дефект", instruction: "Верните" }))
      .toEqual({ ok: false, reason: "scope_invalid" });
  });
});

describe("состояние паспорта", () => {
  it("по умолчанию активен", () => {
    expect(productLifecycle(base)).toBe("ACTIVE");
  });

  it("порядок проверок — порядок тяжести", () => {
    expect(productLifecycle({ ...base, discontinuedAt: DAY })).toBe("DISCONTINUED");
    expect(productLifecycle({ ...base, discontinuedAt: DAY, replacedByProductId: "p2" })).toBe("REPLACED");
    expect(productLifecycle({ ...base, replacedByProductId: "p2", recallActiveAt: DAY })).toBe("RECALLED");
    expect(productLifecycle({ ...base, recallActiveAt: DAY, suspendedAt: DAY })).toBe("BLOCKED");
  });
});

describe("один живой отзыв на паспорт", () => {
  it("второй отзыв поверх живого не объявляется", () => {
    expect(canDeclareRecall({ recallActiveAt: null })).toBe(true);
    expect(canDeclareRecall({ recallActiveAt: DAY })).toBe(false);
  });
});

describe("hold предложения", () => {
  it("держит только поставленная отметка", () => {
    expect(offerHeldByRecall({ recallHoldAt: null })).toBe(false);
    expect(offerHeldByRecall({ recallHoldAt: DAY })).toBe(true);
  });

  it("снять своей подписью можно только при «снять с продажи» и только пока отзыв жив", () => {
    expect(canSellerClearHold({ mode: "WITHDRAW", liftedAt: null })).toBe(true);
    expect(canSellerClearHold({ mode: "BLOCK", liftedAt: null })).toBe(false);
    expect(canSellerClearHold({ mode: "WITHDRAW", liftedAt: DAY })).toBe(false);
    expect(canSellerClearHold(null)).toBe(false);
  });
});

describe("кто объявляет", () => {
  it("хозяин паспорта с правом на паспорта", () => {
    expect(lifecycleActor({ ownerCompanyId: "c1" }, { companyIdsWithProductEdit: ["c1"], isProductModerator: false })).toBe("OWNER");
  });

  it("бесхозный паспорт объявляет платформа, а не любой продавец", () => {
    expect(lifecycleActor({ ownerCompanyId: null }, { companyIdsWithProductEdit: ["c1"], isProductModerator: false })).toBe(null);
    expect(lifecycleActor({ ownerCompanyId: null }, { companyIdsWithProductEdit: [], isProductModerator: true })).toBe("MODERATOR");
  });

  it("чужой хозяин — не повод: сосед не гасит предложения всех остальных", () => {
    expect(lifecycleActor({ ownerCompanyId: "c9" }, { companyIdsWithProductEdit: ["c1"], isProductModerator: false })).toBe(null);
  });
});

describe("замена новой моделью", () => {
  const pub = { id: "p2", publishedAt: DAY, replacedByProductId: null, mergedIntoId: null };

  it("опубликованная чужая модель годится", () => {
    expect(checkReplacement({ id: "p1" }, pub)).toEqual({ ok: true });
  });

  it("на себя нельзя, цепочки запрещены, черновик не годится", () => {
    expect(checkReplacement({ id: "p2" }, pub)).toEqual({ ok: false, reason: "replace_self" });
    expect(checkReplacement({ id: "p1" }, { ...pub, replacedByProductId: "p3" })).toEqual({ ok: false, reason: "replace_chain" });
    expect(checkReplacement({ id: "p1" }, { ...pub, mergedIntoId: "p3" })).toEqual({ ok: false, reason: "replace_chain" });
    expect(checkReplacement({ id: "p1" }, { ...pub, publishedAt: null })).toEqual({ ok: false, reason: "replace_draft" });
    expect(checkReplacement({ id: "p1" }, null)).toEqual({ ok: false, reason: "replace_draft" });
  });
});
