import { describe, expect, it } from "vitest";
import { newTripToken, nextDay, parseTrip, publicTripEvents, tripState, tripTokenHash, tripTokenShaped } from "@/lib/life/trip";
import type { LifeEvent } from "@/lib/life/rules";

const ev = (p: Partial<LifeEvent>): LifeEvent => ({
  kind: "purchase", refId: "r", at: new Date("2026-12-10T10:00:00Z"), lat: 1, lon: 2, place: "P", city: "C",
  title: "T", detail: "секрет", amount: { value: "10", currency: "EUR" }, attendance: null, href: "/x", ...p,
});

describe("поделиться поездкой (JL)", () => {
  it("разбирает поездку", () => {
    expect(parseTrip({ title: " Вена ", fromDay: "2026-12-01", toDay: "2026-12-05" }, "2026-12-27")).toEqual({ ok: true, title: "Вена", fromDay: "2026-12-01", toDay: "2026-12-05" });
    expect(parseTrip({ title: "", fromDay: "2026-12-01", toDay: "2026-12-05" }, "2026-12-27")).toEqual({ ok: false, reason: "title_required" });
    expect(parseTrip({ title: "см. https://x.io", fromDay: "2026-12-01", toDay: "2026-12-05" }, "2026-12-27").ok).toBe(false);
    expect(parseTrip({ title: "a", fromDay: "2026-02-30", toDay: "2026-03-01" }, "2026-12-27")).toEqual({ ok: false, reason: "day_invalid" });
    expect(parseTrip({ title: "a", fromDay: "2026-12-05", toDay: "2026-12-01" }, "2026-12-27")).toEqual({ ok: false, reason: "range_backwards" });
    expect(parseTrip({ title: "a", fromDay: "2026-10-01", toDay: "2026-12-01" }, "2026-12-27")).toEqual({ ok: false, reason: "range_too_long" });
    expect(parseTrip({ title: "a", fromDay: "2027-01-01", toDay: "2027-01-02" }, "2026-12-27")).toEqual({ ok: false, reason: "range_future" });
  });
  it("следующий день через границу года", () => {
    expect(nextDay("2026-12-31")).toBe("2027-01-01");
  });
  it("токен и состояние", () => {
    const t = newTripToken();
    expect(tripTokenShaped(t)).toBe(true);
    expect(tripTokenHash(t)).toHaveLength(64);
    const now = new Date("2026-12-27T00:00:00Z");
    expect(tripState({ expiresAt: new Date("2027-01-01"), revokedAt: null }, now)).toBe("live");
    expect(tripState({ expiresAt: new Date("2026-12-01"), revokedAt: null }, now)).toBe("expired");
    expect(tripState({ expiresAt: new Date("2027-01-01"), revokedAt: now }, now)).toBe("revoked");
  });
  it("наружу не уходят суммы, состав, подарки и неотмеченные занятия", () => {
    const out = publicTripEvents([
      ev({}),
      ev({ kind: "class", attendance: "unmarked" }),
      ev({ kind: "class", attendance: "attended", title: "Йога" }),
      ev({ kind: "giftGiven" }),
      ev({ kind: "mark", detail: "моя заметка" }),
    ]);
    expect(out.map((e) => e.kind)).toEqual(["purchase", "class", "mark"]);
    expect(JSON.stringify(out)).not.toContain("секрет");
    expect(JSON.stringify(out)).not.toContain("EUR");
    expect(out[2].note).toBe("моя заметка");
  });
});
