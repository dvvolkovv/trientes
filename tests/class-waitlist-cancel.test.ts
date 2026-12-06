/**
 * Слайс EA: лист ожидания, исключения серии и срок отмены записи.
 * Спека `docs/superpowers/specs/2026-12-06-wpp-schedule-exceptions-waitlist-design.md`.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  MAX_SLOT_WAITLIST,
  MAX_USER_WAITLIST,
  WAITLIST_HOLD_MIN,
  WAITLIST_MIN_HOLD_MIN,
  WAITLIST_REASONS,
  holdUntilFor,
  offerAcceptable,
  queuePosition,
  waitlistAllowed,
} from "@/lib/classes/waitlist";
import { MAX_RANGE_DAYS, RANGE_REASONS, rangeContains, rangeWindow, slotLocalDay, validateRange } from "@/lib/classes/range";
import { cancelCutoffAt, isLateCancel } from "@/lib/classes/rules";
import { validateOffer } from "@/lib/products/offers-rules";

const now = new Date("2026-12-10T10:00:00Z");
const slot = (over: Partial<{ status: "SCHEDULED" | "CANCELLED"; startsAt: Date; capacity: number | null; bookedSeats: number }> = {}) => ({
  status: "SCHEDULED" as const,
  startsAt: new Date("2026-12-11T18:00:00Z"),
  capacity: 10,
  bookedSeats: 10,
  ...over,
});
const ctx = (over: Partial<{ alreadyBooked: boolean; alreadyWaiting: boolean; userEntries: number; slotEntries: number }> = {}) => ({
  now,
  alreadyBooked: false,
  alreadyWaiting: false,
  userEntries: 0,
  slotEntries: 0,
  ...over,
});

describe("waitlistAllowed", () => {
  it("lets a person queue for a full class", () => {
    expect(waitlistAllowed(slot(), ctx())).toEqual({ ok: true });
  });

  it("has no queue where places are unlimited — the button would be a lie", () => {
    expect(waitlistAllowed(slot({ capacity: null }), ctx())).toEqual({ ok: false, reason: "no_capacity" });
  });

  it("refuses when places are free: you book, not queue", () => {
    expect(waitlistAllowed(slot({ bookedSeats: 7 }), ctx())).toEqual({ ok: false, reason: "seats_available" });
  });

  it("refuses a cancelled and a started class", () => {
    expect(waitlistAllowed(slot({ status: "CANCELLED" }), ctx())).toEqual({ ok: false, reason: "slot_cancelled" });
    expect(waitlistAllowed(slot({ startsAt: new Date("2026-12-10T09:00:00Z") }), ctx())).toEqual({
      ok: false,
      reason: "slot_started",
    });
  });

  it("refuses the booked, the already waiting and the over-limit", () => {
    expect(waitlistAllowed(slot(), ctx({ alreadyBooked: true })).ok).toBe(false);
    expect(waitlistAllowed(slot(), ctx({ alreadyWaiting: true })).ok).toBe(false);
    expect(waitlistAllowed(slot(), ctx({ userEntries: MAX_USER_WAITLIST }))).toEqual({ ok: false, reason: "too_many" });
    expect(waitlistAllowed(slot(), ctx({ slotEntries: MAX_SLOT_WAITLIST }))).toEqual({ ok: false, reason: "slot_crowded" });
  });
});

describe("holdUntilFor", () => {
  it("holds the seat for an hour", () => {
    const until = holdUntilFor({ startsAt: new Date("2026-12-11T18:00:00Z") }, now);
    expect(until?.toISOString()).toBe(new Date(now.getTime() + WAITLIST_HOLD_MIN * 60_000).toISOString());
  });

  it("never holds past the start of the class", () => {
    const starts = new Date(now.getTime() + 20 * 60_000);
    expect(holdUntilFor({ startsAt: starts }, now)?.toISOString()).toBe(starts.toISOString());
  });

  it("does not hold at all right before the start: a dead seat is worse than a freed one", () => {
    const starts = new Date(now.getTime() + (WAITLIST_MIN_HOLD_MIN - 1) * 60_000);
    expect(holdUntilFor({ startsAt: starts }, now)).toBeNull();
  });
});

describe("offerAcceptable", () => {
  const hold = new Date(now.getTime() + 30 * 60_000);
  it("accepts a live offer only", () => {
    expect(offerAcceptable({ status: "OFFERED", holdUntil: hold }, slot(), now)).toBe(true);
    expect(offerAcceptable({ status: "WAITING", holdUntil: hold }, slot(), now)).toBe(false);
    expect(offerAcceptable({ status: "OFFERED", holdUntil: null }, slot(), now)).toBe(false);
    expect(offerAcceptable({ status: "OFFERED", holdUntil: new Date(now.getTime() - 1) }, slot(), now)).toBe(false);
  });

  it("refuses a cancelled or started class", () => {
    expect(offerAcceptable({ status: "OFFERED", holdUntil: hold }, slot({ status: "CANCELLED" }), now)).toBe(false);
    expect(
      offerAcceptable({ status: "OFFERED", holdUntil: hold }, slot({ startsAt: new Date(now.getTime() - 1) }), now),
    ).toBe(false);
  });
});

describe("queuePosition", () => {
  it("counts live rows by time, the offered one first", () => {
    const rows = [
      { id: "b", status: "WAITING" as const, createdAt: new Date("2026-12-09T12:00:00Z") },
      { id: "a", status: "OFFERED" as const, createdAt: new Date("2026-12-09T10:00:00Z") },
      { id: "gone", status: "LEFT" as const, createdAt: new Date("2026-12-09T09:00:00Z") },
    ];
    expect(queuePosition(rows, "a")).toBe(1);
    expect(queuePosition(rows, "b")).toBe(2);
    expect(queuePosition(rows, "gone")).toBeNull();
  });
});

describe("cancel cutoff", () => {
  const s = { startsAt: new Date("2026-12-11T18:00:00Z") };
  it("has no deadline when the seller named none: silence is not a rule", () => {
    expect(cancelCutoffAt(s, null)).toBeNull();
    expect(isLateCancel(s, null, now)).toBe(false);
    expect(isLateCancel(s, 0, now)).toBe(false);
  });

  it("marks a late cancellation but never forbids it", () => {
    expect(cancelCutoffAt(s, 24)?.toISOString()).toBe("2026-12-10T18:00:00.000Z");
    expect(isLateCancel(s, 24, new Date("2026-12-10T17:00:00Z"))).toBe(false);
    expect(isLateCancel(s, 24, new Date("2026-12-10T19:00:00Z"))).toBe(true);
  });
});

describe("range of days", () => {
  it("validates and counts days", () => {
    expect(validateRange("2026-12-24", "2026-12-31")).toEqual({
      ok: true,
      value: { from: "2026-12-24", to: "2026-12-31", days: 8 },
    });
    expect(validateRange("2026-12-24", "2026-12-24").ok).toBe(true);
  });

  it("refuses a broken, a backwards and an over-long period", () => {
    expect(validateRange("nope", "2026-12-31")).toEqual({ ok: false, reason: "day_invalid" });
    expect(validateRange("2026-12-31", "2026-12-24")).toEqual({ ok: false, reason: "range_backwards" });
    expect(validateRange("2026-01-01", "2026-12-31")).toEqual({ ok: false, reason: "range_too_long" });
    // 1 января — 31 марта 2026 это ровно 90 дней включительно: граница годна, следующий день нет.
    expect(validateRange("2026-01-01", "2026-03-31")).toEqual({
      ok: true,
      value: { from: "2026-01-01", to: "2026-03-31", days: MAX_RANGE_DAYS },
    });
    expect(validateRange("2026-01-01", "2026-04-01").ok).toBe(false);
  });

  it("reads the local day in the timezone of the class, not of the server", () => {
    // 23:30 UTC в Вене — уже следующий день; в Лос-Анджелесе — ещё предыдущий.
    const at = new Date("2026-12-24T23:30:00Z");
    expect(slotLocalDay(at, "Europe/Vienna")).toBe("2026-12-25");
    expect(slotLocalDay(at, "America/Los_Angeles")).toBe("2026-12-24");
    expect(rangeContains(slotLocalDay(at, "Europe/Vienna"), "2026-12-25", "2026-12-26")).toBe(true);
    expect(rangeContains(slotLocalDay(at, "America/Los_Angeles"), "2026-12-25", "2026-12-26")).toBe(false);
  });

  it("widens the query window by a day on each side — timezones differ per slot", () => {
    const w = rangeWindow("2026-12-24", "2026-12-31");
    expect(w.gte.toISOString()).toBe("2026-12-23T00:00:00.000Z");
    expect(w.lt.toISOString()).toBe("2027-01-02T00:00:00.000Z");
  });
});

describe("labels exist for every refusal (boundary)", () => {
  const en = JSON.parse(fs.readFileSync(path.join(process.cwd(), "messages/en.json"), "utf8")) as Record<
    string,
    Record<string, Record<string, Record<string, string>>>
  >;

  it("every waitlist reason has words in both places", () => {
    for (const reason of WAITLIST_REASONS) {
      expect(en.classes.waitlist.blocked[reason], `blocked.${reason}`).toBeTruthy();
      expect(en.classes.waitlist.error[reason], `error.${reason}`).toBeTruthy();
    }
  });

  it("every range reason has words", () => {
    for (const reason of RANGE_REASONS) {
      expect(en.cabinetClasses.range.error[reason], `range.error.${reason}`).toBeTruthy();
    }
    for (const extra of ["reason_required", "range_empty", "too_many", "offer_not_found"]) {
      expect(en.cabinetClasses.range.error[extra], `range.error.${extra}`).toBeTruthy();
    }
  });
});

describe("offer cancellation fields", () => {
  const base = {
    price: "19.90",
    currency: "EUR",
    unit: "place",
    cashbackPercent: "",
    onlineUrl: null,
    saleRules: null,
  };

  it("keeps an empty deadline empty: silence is not a rule (precedent BD)", () => {
    const v = validateOffer({ ...base, cancelCutoffHours: "", cancelPolicy: "  " });
    expect(v.ok && v.value.cancelCutoffHours).toBeNull();
    expect(v.ok && v.value.cancelPolicy).toBeNull();
  });

  it("takes whole hours and refuses the rest out loud", () => {
    const ok = validateOffer({ ...base, cancelCutoffHours: "24", cancelPolicy: "No refund within 24 h." });
    expect(ok.ok && ok.value.cancelCutoffHours).toBe(24);
    expect(ok.ok && ok.value.cancelPolicy).toBe("No refund within 24 h.");
    for (const bad of ["0", "-2", "2.5", "999", "abc"]) {
      expect(validateOffer({ ...base, cancelCutoffHours: bad })).toEqual({
        ok: false,
        reason: "cancel_cutoff_invalid",
      });
    }
  });
});
