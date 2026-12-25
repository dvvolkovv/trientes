import { describe, expect, it } from "vitest";
import {
  NEW_COMPANY_DAYS,
  SPIKE_FLOOR,
  STRUCTURING_COUNT,
  detectStructuring,
  detectTurnoverSpikes,
  type Payment,
} from "@/lib/aml/detect";
import { QUEUES } from "@/lib/cases/queues";
import { SUBJECT_QUEUES } from "@/lib/authz/map";
import { CHECKLISTS } from "@/lib/cases/checklists";
import { approveNeedsReason, needsSecondSignature } from "@/lib/cases/approval";
import { presetGrants } from "@/lib/staff/presets";
import en from "../messages/en.json";

const now = new Date("2026-12-25T04:15:00Z");
const day = (n: number) => new Date(now.getTime() - n * 86_400_000);
const pay = (over: Partial<Payment>): Payment => ({
  companyId: "c1",
  at: day(1),
  currency: "EUR",
  amount: 100,
  buyerKey: null,
  ...over,
});

describe("рост оборота у новой компании", () => {
  const young = new Map([["c1", { createdAt: day(20) }]]);
  it("неделя выше порога и в пять раз выше прошлой — сигнал", () => {
    const ps = [pay({ amount: SPIKE_FLOOR, at: day(2) }), pay({ amount: 500, at: day(10) })];
    const [s] = detectTurnoverSpikes(ps, young, now);
    expect(s.facts).toMatchObject({ week: SPIKE_FLOOR, previousWeek: 500, currency: "EUR", companyAgeDays: 20 });
  });
  it("ниже порога, без пятикратного роста или старая компания — молчит", () => {
    expect(detectTurnoverSpikes([pay({ amount: SPIKE_FLOOR - 1 })], young, now)).toEqual([]);
    expect(
      detectTurnoverSpikes([pay({ amount: SPIKE_FLOOR, at: day(2) }), pay({ amount: 3000, at: day(9) })], young, now),
    ).toEqual([]);
    const old = new Map([["c1", { createdAt: day(NEW_COMPANY_DAYS + 1) }]]);
    expect(detectTurnoverSpikes([pay({ amount: SPIKE_FLOOR * 3 })], old, now)).toEqual([]);
  });
  it("валюты не складываются", () => {
    const ps = [pay({ amount: SPIKE_FLOOR / 2 }), pay({ amount: SPIKE_FLOOR / 2, currency: "USD" })];
    expect(detectTurnoverSpikes(ps, young, now)).toEqual([]);
  });
});

describe("дробление", () => {
  const many = (n: number, amount: number, buyerKey: string | null = "u1") =>
    Array.from({ length: n }, (_, i) => pay({ amount, buyerKey, at: new Date(now.getTime() - i * 60_000) }));
  it("пять платежей под порогом одного покупателя за сутки на сумму от 3000 — сигнал", () => {
    const [s] = detectStructuring(many(STRUCTURING_COUNT, 700));
    expect(s.facts).toMatchObject({ payments: 5, sum: 3500, largest: 700 });
  });
  it("аноним, мало платежей, крупные платежи или малая сумма — молчит", () => {
    expect(detectStructuring(many(6, 700, null))).toEqual([]);
    expect(detectStructuring(many(4, 900))).toEqual([]);
    expect(detectStructuring(many(6, 1500))).toEqual([]);
    expect(detectStructuring(many(6, 100))).toEqual([]);
  });
});

describe("очередь и решение", () => {
  it("своя очередь, право, лист проверок, подписи и слова", () => {
    expect(QUEUES.find((q) => q.key === "aml")?.subjectTypes).toEqual(["AML_SIGNAL"]);
    expect(SUBJECT_QUEUES.AML_SIGNAL).toEqual(["aml"]);
    expect(CHECKLISTS.AML_SIGNAL?.filter((c) => c.required).length).toBe(2);
    expect(needsSecondSignature("AML_SIGNAL")).toBe(true);
    expect(approveNeedsReason("AML_SIGNAL")).toBe(true);
    expect(presetGrants("amlOfficer").aml).toBe("APPROVE");
    expect(en.admin.case.decision.aml.approve).toBeTruthy();
    expect(en.admin.queues.names.aml).toBeTruthy();
  });
});
