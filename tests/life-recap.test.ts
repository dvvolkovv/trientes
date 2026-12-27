import { describe, expect, it } from "vitest";
import { badgesOf, parsePeriod, recapOf, yearAgoDay } from "@/lib/life/recap";
import type { LifeEvent } from "@/lib/life/rules";

function ev(p: Partial<LifeEvent> & Pick<LifeEvent, "kind" | "at">): LifeEvent {
  return {
    refId: Math.random().toString(36),
    lat: null,
    lon: null,
    place: null,
    city: null,
    title: "",
    detail: null,
    amount: null,
    attendance: null,
    href: null,
    ...p,
  };
}

describe("recapOf", () => {
  it("считает по видам, траты по валютам раздельно и не путает неотмеченный приход", () => {
    const r = recapOf(
      [
        ev({ kind: "purchase", at: new Date("2026-12-01T10:00:00Z"), amount: { value: "10.10", currency: "EUR" }, city: "Wien", lat: 1, lon: 1 }),
        ev({ kind: "purchase", at: new Date("2026-12-01T12:00:00Z"), amount: { value: "0.20", currency: "EUR" }, city: "Wien", lat: 1, lon: 1 }),
        ev({ kind: "purchase", at: new Date("2026-12-02T12:00:00Z"), amount: { value: "100", currency: "CZK" }, city: "Praha", lat: 2, lon: 2 }),
        ev({ kind: "class", at: new Date("2026-12-03T12:00:00Z"), attendance: "attended" }),
        ev({ kind: "class", at: new Date("2026-12-04T12:00:00Z"), attendance: "unmarked" }),
        ev({ kind: "giftGiven", at: new Date("2026-12-05T12:00:00Z") }),
        ev({ kind: "mark", at: new Date("2026-12-06T12:00:00Z"), lat: 3, lon: 3 }),
      ],
      "UTC",
    );
    expect(r.purchases).toBe(3);
    expect(r.spend).toEqual([
      { currency: "CZK", value: 100 },
      { currency: "EUR", value: 10.3 },
    ]);
    expect(r.classesAttended).toBe(1);
    expect(r.classesUnmarked).toBe(1);
    expect(r.places).toBe(3);
    expect(r.cities).toEqual(["Wien", "Praha"]);
    expect(r.busiestDay).toEqual({ day: "2026-12-01", count: 2 });
  });

  it("день с одним событием самым насыщенным не называем", () => {
    expect(recapOf([ev({ kind: "mark", at: new Date() })], "UTC").busiestDay).toBeNull();
    expect(recapOf([], "UTC").total).toBe(0);
  });
});

describe("parsePeriod", () => {
  const now = new Date("2026-12-27T12:00:00Z");
  it("месяц и год, негодное — текущее", () => {
    expect(parsePeriod({ m: "2026-03" }, now, "UTC")).toEqual({ kind: "month", month: "2026-03" });
    expect(parsePeriod({ m: "2026-13" }, now, "UTC")).toEqual({ kind: "month", month: "2026-12" });
    expect(parsePeriod({ p: "year", y: "2025" }, now, "UTC")).toEqual({ kind: "year", year: 2025 });
    expect(parsePeriod({ p: "year", y: "abc" }, now, "UTC")).toEqual({ kind: "year", year: 2026 });
  });
});

describe("yearAgoDay", () => {
  it("тот же день прошлого года в поясе человека; 29 февраля без пары — null", () => {
    expect(yearAgoDay(new Date("2026-12-27T23:30:00Z"), "Europe/Vienna")).toBe("2025-12-28");
    expect(yearAgoDay(new Date("2028-02-29T12:00:00Z"), "UTC")).toBeNull();
  });
});

describe("badgesOf", () => {
  it("значки по фактам с прогрессом, без выдуманного", () => {
    const events: LifeEvent[] = [
      ev({ kind: "purchase", at: new Date("2026-01-01T10:00:00Z"), title: "Лавка", city: "Wien" }),
      ev({ kind: "purchase", at: new Date("2026-02-01T10:00:00Z"), title: "Кофейня", city: "Praha" }),
      ...Array.from({ length: 8 }, (_, i) => ev({ kind: "class", at: new Date(Date.UTC(2026, 3, i + 1)), attendance: "attended" })),
      ev({ kind: "class", at: new Date("2026-05-01T10:00:00Z"), attendance: "unmarked" }),
      ...Array.from({ length: 4 }, (_, i) => ev({ kind: "mark", at: new Date(Date.UTC(2026, 6, i + 1)), lat: i + 1, lon: 1 })),
    ];
    const b = Object.fromEntries(badgesOf(events, { praised: 1, reviews: 0 }, "UTC").map((x) => [x.key, x]));
    expect(b.firstPurchase).toMatchObject({ earned: true, detail: "Лавка" });
    expect(b.twoCities).toMatchObject({ earned: true, detail: "Praha" });
    expect(b.tenClasses).toMatchObject({ earned: false, progress: { have: 8, need: 10 } });
    expect(b.praise.earned).toBe(true);
    expect(b.firstReview.earned).toBe(false);
    expect(b.firstGift.earned).toBe(false);
    expect(b.fivePlaces).toMatchObject({ earned: false, progress: { have: 4, need: 5 } });
  });
});
