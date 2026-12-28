import { describe, expect, it } from "vitest";
import { citiesOf, groupByDay, lifeTimezone, parseMark, parseMonth, pathPoints, shiftMonth, type LifeEvent } from "@/lib/life/rules";

const ev = (over: Partial<LifeEvent>): LifeEvent => ({
  kind: "purchase",
  refId: "x",
  at: new Date("2026-12-10T10:00:00Z"),
  lat: null,
  lon: null,
  place: null,
  city: null,
  title: "t",
  detail: null,
  amount: null,
  attendance: null,
  href: null,
  ...over,
});

describe("летопись «Моя жизнь»", () => {
  it("месяц: негодное значение — текущий месяц", () => {
    expect(parseMonth("2026-13", new Date("2026-12-27T00:00:00Z"), "UTC")).toBe("2026-12");
    expect(parseMonth("2025-03", new Date(), "UTC")).toBe("2025-03");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
  });

  it("день считается в поясе человека", () => {
    const late = ev({ at: new Date("2026-12-10T23:30:00Z") });
    expect(groupByDay([late], "Europe/Vienna")[0].day).toBe("2026-12-11");
    expect(groupByDay([late], "UTC")[0].day).toBe("2026-12-10");
  });

  it("новые дни сверху, внутри дня по времени", () => {
    const days = groupByDay(
      [
        ev({ refId: "a", at: new Date("2026-12-10T15:00:00Z") }),
        ev({ refId: "b", at: new Date("2026-12-12T09:00:00Z") }),
        ev({ refId: "c", at: new Date("2026-12-10T08:00:00Z") }),
      ],
      "UTC",
    );
    expect(days.map((d) => d.day)).toEqual(["2026-12-12", "2026-12-10"]);
    expect(days[1].events.map((e) => e.refId)).toEqual(["c", "a"]);
  });

  it("дорожка — только с местом, повтор подряд схлопывается", () => {
    const p = pathPoints([
      ev({ at: new Date("2026-12-10T08:00:00Z"), lat: 48.2, lon: 16.3 }),
      ev({ at: new Date("2026-12-10T09:00:00Z"), lat: 48.2, lon: 16.3 }),
      ev({ at: new Date("2026-12-10T10:00:00Z") }),
      ev({ at: new Date("2026-12-10T11:00:00Z"), lat: 50, lon: 14 }),
    ]);
    expect(p.map((x) => x.lat)).toEqual([48.2, 50]);
  });

  it("города — по числу событий", () => {
    expect(citiesOf([ev({ city: "Prague" }), ev({ city: "Vienna" }), ev({ city: "Vienna" }), ev({})])).toEqual(["Vienna", "Prague"]);
  });

  it("пояс: незнакомый и пустой — UTC с признаком", () => {
    expect(lifeTimezone(null)).toEqual({ tz: "UTC", named: false });
    expect(lifeTimezone("Nowhere/Nope")).toEqual({ tz: "UTC", named: false });
    expect(lifeTimezone("Europe/Vienna")).toEqual({ tz: "Europe/Vienna", named: true });
  });

  it("отметка: место или слова, (0,0) и половина координаты отвергаются", () => {
    expect(parseMark({}).ok).toBe(false);
    expect(parseMark({ lat: 0, lon: 0 })).toEqual({ ok: false, reason: "coords_invalid" });
    expect(parseMark({ lat: 48 })).toEqual({ ok: false, reason: "coords_invalid" });
    expect(parseMark({ lat: 200, lon: 1 })).toEqual({ ok: false, reason: "coords_invalid" });
    expect(parseMark({ note: "x".repeat(2001) })).toEqual({ ok: false, reason: "note_too_long" });
    const ok = parseMark({ lat: 48.2081743, lon: 16.3738189, note: "  кофе  ", placeLabel: "" });
    expect(ok).toEqual({ ok: true, value: { lat: 48.208174, lon: 16.373819, placeLabel: null, note: "кофе" } });
    expect(parseMark({ placeLabel: "Вена" }).ok).toBe(true);
  });
});

describe("отметка с фото", () => {
  it("одно фото делает отметку непустой", async () => {
    const { parseMark } = await import("@/lib/life/rules");
    expect(parseMark({}).ok).toBe(false);
    expect(parseMark({ hasPhoto: true }).ok).toBe(true);
  });
});
