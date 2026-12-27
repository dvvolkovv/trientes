import { describe, expect, it } from "vitest";
import {
  MIN_SESSION,
  overlapsAny,
  plannedCount,
  sessionStarts,
  splitIntoSessions,
  validSession,
  weekSummary,
} from "@/lib/classes/time-blocks";
import { sessionPrice, sessionUnits } from "@/lib/classes/rules";
import { isSchedulable, sessionKind } from "@/lib/products/kinds";
import { primaryAction } from "@/lib/products/buy-box";
import { blocksFor } from "@/lib/products/card-layout";

const at = (iso: string) => new Date(iso);

describe("время приёма услуги и аренды (JF)", () => {
  it("расписание — у занятия, услуги и аренды; сеансы — только у услуги и аренды", () => {
    expect(["CLASS", "SERVICE", "BOOKING"].every(isSchedulable)).toBe(true);
    expect(isSchedulable("GOODS")).toBe(false);
    expect(isSchedulable("PASS")).toBe(false);
    expect(sessionKind("CLASS")).toBe(false);
    expect(sessionKind("SERVICE") && sessionKind("BOOKING")).toBe(true);
  });

  it("окно режется на сеансы, хвост короче сеанса не становится сеансом", () => {
    const starts = sessionStarts({ from: "10:00", to: "12:40" }, 60);
    expect(starts).toEqual([600, 660]);
    expect(sessionStarts({ from: "10:00", to: "10:30" }, 60)).toEqual([]);
    expect(plannedCount([{ days: ["mon", "tue"], from: "10:00", to: "18:00", seats: "1" }], 2, 60)).toBe(32);
    expect(plannedCount([{ days: ["mon", "tue"], from: "10:00", to: "18:00", seats: "1" }], 2)).toBe(4);
  });

  it("сеанс: от 15 минут до суток, целым числом", () => {
    expect(validSession("60")).toBe(60);
    expect(validSession(String(MIN_SESSION - 1))).toBeNull();
    expect(validSession("45.5")).toBeNull();
    expect(validSession("abc")).toBeNull();
  });

  it("сервер режет запланированное окно и ловит пересечение", () => {
    const parts = splitIntoSessions([{ startsAt: at("2027-01-04T09:00:00Z"), endsAt: at("2027-01-04T12:00:00Z") }], 90);
    expect(parts).toHaveLength(2);
    expect(parts[1].endsAt.toISOString()).toBe("2027-01-04T12:00:00.000Z");
    expect(overlapsAny(parts, [{ startsAt: at("2027-01-04T11:59:00Z"), endsAt: at("2027-01-04T13:00:00Z") }])).toBe(true);
    // Встык — не пересечение.
    expect(overlapsAny(parts, [{ startsAt: at("2027-01-04T12:00:00Z"), endsAt: at("2027-01-04T13:00:00Z") }])).toBe(false);
  });

  it("неделя услуги склеивает сеансы встык в окно, у занятий — нет", () => {
    const slots = [
      { startsAt: at("2027-01-04T09:00:00Z"), endsAt: at("2027-01-04T10:00:00Z"), timezone: "UTC" },
      { startsAt: at("2027-01-04T10:00:00Z"), endsAt: at("2027-01-04T11:00:00Z"), timezone: "UTC" },
    ];
    expect(weekSummary(slots, { mergeTouching: true })).toEqual([{ runs: [["mon", "mon"]], from: "09:00", to: "11:00" }]);
    expect(weekSummary(slots)).toHaveLength(2);
  });

  it("аренда «за час» на два часа стоит две цены часа, прочее — одну", () => {
    const s = at("2027-01-04T09:00:00Z");
    const e = at("2027-01-04T11:00:00Z");
    expect(sessionUnits("hour", s, e)).toBe(2);
    expect(sessionUnits("service", s, e)).toBe(1);
    expect(sessionPrice(12.5, 2)).toBe(25);
  });

  it("услуга со временем приёма зовёт записаться, без него — заказать", () => {
    expect(primaryAction({ kind: "SERVICE", offerCount: 1, hasSlots: true })).toEqual({ key: "book", anchor: "schedule" });
    expect(primaryAction({ kind: "SERVICE", offerCount: 1, hasSlots: false })?.key).toBe("order");
    expect(blocksFor("BOOKING")).toContain("schedule");
  });
});
