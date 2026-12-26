import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { factorDenial, FACTOR_FRESH_MS } from "@/lib/pay-link/factor";
import {
  cooldownPassed,
  parsePayoutReason,
  payoutRisk,
  PAYOUT_COOLDOWN_MS,
  PAYOUT_REASONS,
} from "@/lib/pay-link/payout-change-rules";
import { approvalBlockers } from "@/lib/cases/approval";
import { checklistFor } from "@/lib/cases/checklists";
import { queueOfSubject } from "@/lib/cases/queues";
import en from "../messages/en.json";

const now = new Date("2026-12-26T12:00:00Z");

describe("второй фактор у кошелька (слайс IZ)", () => {
  it("без фактора — mfa_required, без свежего кода — mfa_stale", () => {
    expect(factorDenial({ enrolled: false, mfaAt: now }, now)).toBe("mfa_required");
    expect(factorDenial({ enrolled: true, mfaAt: null }, now)).toBe("mfa_stale");
    expect(factorDenial({ enrolled: true, mfaAt: new Date(now.getTime() - FACTOR_FRESH_MS) }, now)).toBe("mfa_stale");
    expect(factorDenial({ enrolled: true, mfaAt: new Date(now.getTime() - 60_000) }, now)).toBeNull();
  });
});

describe("просьба о смене кошелька", () => {
  it("причина — только из закрытого списка", () => {
    expect(parsePayoutReason("NEW_PHONE")).toBe("NEW_PHONE");
    expect(parsePayoutReason("anything")).toBeNull();
    expect(parsePayoutReason(undefined)).toBeNull();
  });

  it("высокий риск — при свежей смене почты, коде восстановления или новом факторе", () => {
    const day = 24 * 60 * 60_000;
    expect(payoutRisk({ contactChangedAt: null, recoveryUsedAt: null, factorSince: new Date(now.getTime() - 30 * day) }, now))
      .toEqual({ level: "NORMAL", why: [] });
    expect(payoutRisk({ contactChangedAt: new Date(now.getTime() - day), recoveryUsedAt: null, factorSince: null }, now).level)
      .toBe("HIGH");
    expect(payoutRisk({ contactChangedAt: null, recoveryUsedAt: new Date(now.getTime() - day), factorSince: null }, now).why)
      .toEqual(["recovery_code_used"]);
  });

  it("одобрить раньше суток на отмену нельзя", () => {
    const until = new Date(now.getTime() + PAYOUT_COOLDOWN_MS);
    expect(cooldownPassed(until, now)).toBe(false);
    expect(cooldownPassed(until, new Date(until.getTime() + 1))).toBe(true);
    const gate = { requiredPending: 0, resubmitDocs: 0, reviewedById: "a", meId: "b", otherApproversCount: 1 };
    expect(approvalBlockers({ ...gate, notBefore: until, now })).toEqual(["cooling_off"]);
    expect(approvalBlockers({ ...gate, notBefore: until, now: new Date(until.getTime() + 1) })).toEqual([]);
  });

  it("дело живёт в своей очереди и требует связаться с владельцем", () => {
    expect(queueOfSubject("PAYOUT_CHANGE")?.key).toBe("payouts");
    const required = checklistFor("PAYOUT_CHANGE").filter((c) => c.required).map((c) => c.key);
    expect(required).toEqual(["ownerReached", "sameOwner"]);
  });

  it("у каждой причины и каждого отказа есть слова", () => {
    const g = (en as unknown as { payoutGuard: Record<string, Record<string, string>> }).payoutGuard;
    for (const r of PAYOUT_REASONS) expect(g.reason[r]).toBeTruthy();
    for (const e of ["mfa_required", "mfa_stale", "change_pending", "reason_required"]) expect(g.error[e]).toBeTruthy();
    const blockers = (en as unknown as { admin: { case: { decision: { blockers: Record<string, string> } } } }).admin
      .case.decision.blockers;
    expect(blockers.cooling_off).toBeTruthy();
  });
});

describe("кошелёк нельзя отпереть удалением (слайс IZ)", () => {
  it("«отключить» останавливает приём, а не удаляет ссылку", () => {
    for (const f of ["src/app/actions/personal-pay.ts", "src/app/actions/pay-link.ts"]) {
      const src = readFileSync(f, "utf8");
      expect(src).not.toMatch(/removePersonalLink|deletePayLink/);
      expect(src).toMatch(/stopPayLink/);
    }
  });

  it("суточная проверка не снимает остановку владельцем", () => {
    const src = readFileSync("src/lib/pay-link/sweep.ts", "utf8");
    expect(src.match(/where: NOT_OWNER_STOPPED/g)?.length).toBe(2);
  });
});
