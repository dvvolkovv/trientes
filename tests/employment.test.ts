import { describe, it, expect } from "vitest";
import {
  COMPANY_REASONS,
  PERSON_REASONS,
  canLeaveByButton,
  lastDayFrom,
  reasonsFor,
  validateContract,
  validateTermination,
} from "@/lib/employment/rules";

const BASE = {
  kind: "EMPLOYMENT",
  position: "Бариста",
  role: "VIEWER",
  rateAmount: "2400",
  rateCurrency: "EUR",
  rateUnit: "MONTH",
  startDate: "2027-01-15",
  noticeDays: "30",
};

describe("условия договора", () => {
  it("принимает полный трудовой договор", () => {
    const r = validateContract(BASE, null);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.rateAmount).toBe("2400.00");
    expect(r.data.noticeDays).toBe(30);
  });

  it("трудовой договор без ставки не принимается, а договор услуг — да", () => {
    expect(validateContract({ ...BASE, rateAmount: "" }, null)).toEqual({ ok: false, reason: "rate_required" });
    const services = validateContract({ ...BASE, kind: "SERVICES", rateAmount: "" }, null);
    expect(services.ok).toBe(true);
    if (services.ok) expect(services.data.rateAmount).toBeNull();
  });

  it("роль OWNER договором не выдаётся", () => {
    expect(validateContract({ ...BASE, role: "OWNER" }, null)).toEqual({ ok: false, reason: "role_invalid" });
  });

  it("законный минимум страны держит дверь записи и называет число", () => {
    expect(validateContract({ ...BASE, noticeDays: "7" }, 14)).toEqual({
      ok: false,
      reason: "notice_below_minimum",
      minimum: 14,
    });
    // Больший срок законен: предупредить заранее — право сторон.
    expect(validateContract({ ...BASE, noticeDays: "30" }, 14).ok).toBe(true);
    // Профиля страны нет — проверять нечем (fail-open EP).
    expect(validateContract({ ...BASE, noticeDays: "1" }, null).ok).toBe(true);
  });

  it("ноль сроком не является", () => {
    expect(validateContract({ ...BASE, noticeDays: "0" }, null)).toEqual({ ok: false, reason: "notice_invalid" });
  });

  it("испытательный срок кончается после начала работы и не длиннее года", () => {
    expect(validateContract({ ...BASE, probationUntil: "2027-01-01" }, null)).toEqual({
      ok: false,
      reason: "probation_invalid",
    });
    expect(validateContract({ ...BASE, probationUntil: "2029-01-01" }, null)).toEqual({
      ok: false,
      reason: "probation_invalid",
    });
    expect(validateContract({ ...BASE, probationUntil: "2027-04-15" }, null).ok).toBe(true);
  });

  it("негодная валюта и негодная ставка названы своими словами", () => {
    expect(validateContract({ ...BASE, rateCurrency: "XXX" }, null)).toEqual({ ok: false, reason: "currency_invalid" });
    expect(validateContract({ ...BASE, rateAmount: "много" }, null)).toEqual({ ok: false, reason: "rate_invalid" });
  });

  it("часы в неделю — целое число до 80", () => {
    expect(validateContract({ ...BASE, hoursPerWeek: "100" }, null)).toEqual({ ok: false, reason: "hours_invalid" });
    const ok = validateContract({ ...BASE, hoursPerWeek: "38" }, null);
    expect(ok.ok && ok.data.hoursPerWeek).toBe(38);
  });
});

describe("последний рабочий день", () => {
  it("считается от полуночи дня подачи плюс срок предупреждения", () => {
    const d = lastDayFrom(new Date("2026-12-19T22:30:00.000Z"), 14);
    expect(d.toISOString().slice(0, 10)).toBe("2027-01-02");
  });
});

describe("заявление и уведомление", () => {
  const submittedAt = new Date("2026-12-19T10:00:00.000Z");

  it("причины разделены по сторонам", () => {
    expect(reasonsFor("PERSON")).toEqual(PERSON_REASONS);
    expect(reasonsFor("COMPANY")).toEqual(COMPANY_REASONS);
    // Сокращение штата не бывает желанием уходящего.
    expect(validateTermination({ reasonKey: "redundancy" }, { initiator: "PERSON", submittedAt, noticeDays: 14 })).toEqual(
      { ok: false, reason: "reason_invalid" },
    );
  });

  it("без названной даты берётся ближайший возможный день", () => {
    const r = validateTermination({ reasonKey: "own_wish" }, { initiator: "PERSON", submittedAt, noticeDays: 14 });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data.requestedLastDay.toISOString().slice(0, 10)).toBe("2027-01-02");
  });

  it("день раньше срока предупреждения отвергается и называет ближайший", () => {
    const r = validateTermination(
      { reasonKey: "own_wish", lastDay: "2026-12-22" },
      { initiator: "PERSON", submittedAt, noticeDays: 14 },
    );
    expect(r).toEqual({ ok: false, reason: "last_day_too_soon", earliest: "2027-01-02" });
  });

  it("более поздний день законен", () => {
    const r = validateTermination(
      { reasonKey: "mutual", lastDay: "2027-02-01" },
      { initiator: "PERSON", submittedAt, noticeDays: 14 },
    );
    expect(r.ok && r.data.requestedLastDay.toISOString().slice(0, 10)).toBe("2027-02-01");
  });

  it("причина «другое» требует слов", () => {
    expect(validateTermination({ reasonKey: "other" }, { initiator: "PERSON", submittedAt, noticeDays: 14 })).toEqual({
      ok: false,
      reason: "comment_required",
    });
    expect(
      validateTermination(
        { reasonKey: "other", comment: "переезжаю к семье" },
        { initiator: "PERSON", submittedAt, noticeDays: 14 },
      ).ok,
    ).toBe(true);
  });
});

describe("уход из команды кнопкой", () => {
  it("живой договор уход кнопкой закрывает, прочие состояния — нет", () => {
    expect(canLeaveByButton("ACTIVE")).toBe(false);
    expect(canLeaveByButton("SENT")).toBe(false);
    expect(canLeaveByButton("ENDED")).toBe(true);
    expect(canLeaveByButton(null)).toBe(true);
  });
});
