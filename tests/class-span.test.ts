import { describe, expect, it } from "vitest";
import { availableSpan, parseSpanMax, spanChain, type SpanSlot } from "@/lib/classes/span";
import { sessionUnits } from "@/lib/classes/rules";
import { rescheduleAllowed } from "@/lib/products/warranty";

const H = 3_600_000;
const t0 = new Date("2027-01-04T10:00:00Z").getTime();
function slot(i: number, over: Partial<SpanSlot> = {}): SpanSlot {
  return {
    id: `s${i}`,
    startsAt: new Date(t0 + i * H),
    endsAt: new Date(t0 + (i + 1) * H),
    timezone: "Europe/Vienna",
    pointId: "p1",
    room: "Кабинет 1",
    instructorUserId: null,
    online: false,
    capacity: 1,
    bookedSeats: 0,
    status: "SCHEDULED",
    spanCount: 1,
    mergedIntoId: null,
    ...over,
  };
}

describe("parseSpanMax", () => {
  it("empty and 1 mean no choice", () => {
    expect(parseSpanMax("")).toEqual({ ok: true, value: null });
    expect(parseSpanMax("1")).toEqual({ ok: true, value: null });
    expect(parseSpanMax(null)).toEqual({ ok: true, value: null });
  });
  it("2…8 accepted, others rejected", () => {
    expect(parseSpanMax("3")).toEqual({ ok: true, value: 3 });
    expect(parseSpanMax(8)).toEqual({ ok: true, value: 8 });
    expect(parseSpanMax("9").ok).toBe(false);
    expect(parseSpanMax("два").ok).toBe(false);
    expect(parseSpanMax("2.5").ok).toBe(false);
  });
});

describe("spanChain", () => {
  const pool = [slot(1), slot(2), slot(3)];
  it("takes touching free neighbours in order", () => {
    expect(spanChain(slot(0), [...pool].reverse(), 3)?.map((s) => s.id)).toEqual(["s1", "s2"]);
  });
  it("want 1 is just the slot itself", () => {
    expect(spanChain(slot(0), pool, 1)).toEqual([]);
  });
  it("a gap breaks the chain", () => {
    expect(spanChain(slot(0), [slot(2)], 2)).toBeNull();
  });
  it("a booked neighbour breaks the chain", () => {
    expect(spanChain(slot(0), [slot(1, { bookedSeats: 1 })], 2)).toBeNull();
  });
  it("another room or teacher is not a neighbour", () => {
    expect(spanChain(slot(0), [slot(1, { room: "Кабинет 2" })], 2)).toBeNull();
    expect(spanChain(slot(0), [slot(1, { instructorUserId: "u" })], 2)).toBeNull();
  });
  it("room compared by key, not by spelling", () => {
    expect(spanChain(slot(0), [slot(1, { room: " кабинет  1 " })], 2)).not.toBeNull();
  });
  it("an absorbed or cancelled neighbour is not free", () => {
    expect(spanChain(slot(0), [slot(1, { mergedIntoId: "x" })], 2)).toBeNull();
    expect(spanChain(slot(0), [slot(1, { status: "CANCELLED" })], 2)).toBeNull();
  });
  it("a taken primary cannot start a chain", () => {
    expect(spanChain(slot(0, { bookedSeats: 1 }), pool, 2)).toBeNull();
  });
});

describe("availableSpan", () => {
  it("no limit — one session", () => {
    expect(availableSpan(slot(0), [slot(1)], null)).toBe(1);
  });
  it("capped by the seller limit and by free neighbours", () => {
    expect(availableSpan(slot(0), [slot(1), slot(2), slot(3)], 2)).toBe(2);
    expect(availableSpan(slot(0), [slot(1), slot(2, { bookedSeats: 1 })], 5)).toBe(2);
  });
});

describe("sessionUnits with span", () => {
  it("per-service price counts sessions, per-hour counts length", () => {
    const a = new Date(t0);
    const b = new Date(t0 + 3 * H);
    expect(sessionUnits("service", a, b, 3)).toBe(3);
    expect(sessionUnits("hour", a, b, 3)).toBe(3);
    expect(sessionUnits("service", a, new Date(t0 + H))).toBe(1);
  });
});

describe("reschedule of a multi-session booking", () => {
  it("is refused with its own reason", () => {
    const r = rescheduleAllowed(
      { status: "BOOKED", movedFromSlotId: null },
      { id: "s0", startsAt: new Date(Date.now() + 48 * H), offerId: "o", spanCount: 2 },
      { now: new Date(), late: false },
    );
    expect(r).toEqual({ ok: false, reason: "span_no_move" });
  });
});
