import { describe, expect, it } from "vitest";
import {
  MAX_SERIES_WEEKS,
  MAX_USER_FUTURE_BOOKINGS,
  bookingAllowed,
  canMarkAttendance,
  cancelBookingAllowed,
  expandSeries,
  parseTimeMinutes,
  seatsLeft,
  slotCancellable,
  slotManagedBy,
  weekdayOf,
} from "@/lib/classes/rules";
import { zonedInstant } from "@/lib/reports/period";

const known = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const NOW = new Date("2026-12-04T08:00:00.000Z");

function series(over: Partial<Parameters<typeof expandSeries>[0]> = {}) {
  return expandSeries(
    {
      startDay: "2026-12-08",
      time: "19:00",
      durationMin: 60,
      capacity: 12,
      online: false,
      timezone: "Europe/Vienna",
      weekdays: [],
      weeks: 1,
      ...over,
    },
    { now: NOW, knownTimezone: known },
  );
}

describe("время слота", () => {
  it("местное время собирается в мгновение UTC с поясом слота", () => {
    // Вена в декабре на UTC+1: 19:00 местного — это 18:00 UTC.
    expect(zonedInstant("2026-12-08", 19 * 60, "Europe/Vienna").toISOString()).toBe("2026-12-08T18:00:00.000Z");
    // Летом тот же пояс на UTC+2 — и это главная причина, по которой серия считается по
    // локальной дате, а не прибавлением недели в миллисекундах.
    expect(zonedInstant("2026-07-08", 19 * 60, "Europe/Vienna").toISOString()).toBe("2026-07-08T17:00:00.000Z");
  });

  it("серия через перевод часов держит местное время каждого занятия", () => {
    // Перевод часов в ЕС — 29 марта 2026. Серия по вторникам из марта в апрель.
    const made = expandSeries(
      {
        startDay: "2026-03-24",
        time: "19:00",
        durationMin: 60,
        capacity: 10,
        online: false,
        timezone: "Europe/Vienna",
        weekdays: ["tue"],
        weeks: 3,
      },
      { now: new Date("2026-03-20T00:00:00.000Z"), knownTimezone: known },
    );
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(made.slots.map((s) => s.startsAt.toISOString())).toEqual([
      "2026-03-24T18:00:00.000Z",
      "2026-03-31T17:00:00.000Z",
      "2026-04-07T17:00:00.000Z",
    ]);
    // Местное время у всех трёх одно и то же — ровно этого продавец и просил.
    for (const slot of made.slots) {
      expect(
        new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Vienna", hour: "2-digit", minute: "2-digit", hour12: false })
          .format(slot.startsAt),
      ).toBe("19:00");
    }
  });

  it("часы читаются только в виде ЧЧ:ММ", () => {
    expect(parseTimeMinutes("19:00")).toBe(1140);
    expect(parseTimeMinutes("07:05")).toBe(425);
    expect(parseTimeMinutes("7:5")).toBeNull();
    expect(parseTimeMinutes("24:00")).toBeNull();
    expect(parseTimeMinutes("19:60")).toBeNull();
  });

  it("неделя считается с понедельника", () => {
    expect(weekdayOf("2026-12-07")).toBe("mon");
    expect(weekdayOf("2026-12-13")).toBe("sun");
  });
});

describe("разворот серии", () => {
  it("без дней недели — одно занятие", () => {
    const made = series();
    expect(made.ok).toBe(true);
    if (made.ok) expect(made.slots).toHaveLength(1);
  });

  it("по двум дням на четыре недели — восемь занятий", () => {
    const made = series({ weekdays: ["tue", "thu"], weeks: 4 });
    expect(made.ok).toBe(true);
    if (made.ok) expect(made.slots).toHaveLength(8);
  });

  it("прошедшее занятие не ставится", () => {
    expect(series({ startDay: "2026-12-01" })).toEqual({ ok: false, reason: "past" });
    // Серия целиком в прошлом — своя причина: человек выбрал прошлый месяц, а не дату.
    expect(series({ startDay: "2026-11-01", weekdays: ["tue"], weeks: 2 })).toEqual({
      ok: false,
      reason: "series_empty",
    });
  });

  it("негодные числа и зоны отвергаются своими причинами", () => {
    expect(series({ capacity: 0 })).toEqual({ ok: false, reason: "capacity_invalid" });
    expect(series({ capacity: 500 })).toEqual({ ok: false, reason: "capacity_invalid" });
    expect(series({ durationMin: 1 })).toEqual({ ok: false, reason: "duration_invalid" });
    expect(series({ durationMin: 1000 })).toEqual({ ok: false, reason: "duration_invalid" });
    expect(series({ timezone: "Mars/Olympus" })).toEqual({ ok: false, reason: "timezone_invalid" });
    expect(series({ startDay: "2026-02-31" })).toEqual({ ok: false, reason: "day_invalid" });
    expect(series({ weekdays: ["funday"], weeks: 1 })).toEqual({ ok: false, reason: "weekdays_invalid" });
    expect(series({ weekdays: ["tue"], weeks: MAX_SERIES_WEEKS + 1 })).toEqual({ ok: false, reason: "weeks_invalid" });
  });
});

describe("запись на занятие", () => {
  const slot = {
    status: "SCHEDULED" as const,
    startsAt: new Date("2026-12-08T18:00:00.000Z"),
    capacity: 2,
    bookedSeats: 1,
  };
  const ctx = { now: NOW, alreadyBooked: false, futureBookings: 0 };

  it("свободное место — можно", () => {
    expect(bookingAllowed(slot, ctx)).toEqual({ ok: true });
    expect(seatsLeft(slot)).toBe(1);
  });

  it("полный слот, отменённый, начавшийся и повтор — свои причины", () => {
    expect(bookingAllowed({ ...slot, bookedSeats: 2 }, ctx)).toEqual({ ok: false, reason: "slot_full" });
    expect(bookingAllowed({ ...slot, status: "CANCELLED" }, ctx)).toEqual({ ok: false, reason: "slot_cancelled" });
    expect(bookingAllowed({ ...slot, startsAt: new Date("2026-12-04T07:00:00.000Z") }, ctx)).toEqual({
      ok: false,
      reason: "slot_started",
    });
    expect(bookingAllowed(slot, { ...ctx, alreadyBooked: true })).toEqual({ ok: false, reason: "already_booked" });
    expect(bookingAllowed(slot, { ...ctx, futureBookings: MAX_USER_FUTURE_BOOKINGS })).toEqual({
      ok: false,
      reason: "too_many",
    });
  });

  it("переполненный слот даёт ноль мест, а не отрицательное число", () => {
    expect(seatsLeft({ ...slot, bookedSeats: 5 })).toBe(0);
  });

  it("свою запись можно снять до начала и нельзя после", () => {
    expect(cancelBookingAllowed({ status: "BOOKED" }, slot, NOW)).toBe(true);
    expect(cancelBookingAllowed({ status: "BOOKED" }, { ...slot, startsAt: new Date("2026-12-04T07:00:00.000Z") }, NOW)).toBe(false);
    expect(cancelBookingAllowed({ status: "CANCELLED" }, slot, NOW)).toBe(false);
    expect(cancelBookingAllowed({ status: "ATTENDED" }, slot, NOW)).toBe(false);
  });
});

describe("отметка прихода и кто ведёт слот", () => {
  const started = {
    status: "SCHEDULED" as const,
    startsAt: new Date("2026-12-04T07:00:00.000Z"),
    capacity: 10,
    bookedSeats: 1,
  };

  it("до начала не отмечаем, после — да", () => {
    expect(canMarkAttendance({ status: "BOOKED" }, started, NOW)).toBe(true);
    expect(canMarkAttendance({ status: "BOOKED" }, { ...started, startsAt: new Date("2026-12-08T18:00:00.000Z") }, NOW)).toBe(false);
    expect(canMarkAttendance({ status: "CANCELLED" }, started, NOW)).toBe(false);
    expect(canMarkAttendance({ status: "BOOKED" }, { ...started, status: "CANCELLED" }, NOW)).toBe(false);
    // Переотметка законна: инструктор поправляет «не пришёл» на «пришёл».
    expect(canMarkAttendance({ status: "NO_SHOW" }, started, NOW)).toBe(true);
  });

  it("инструктор ведёт свой слот без права на раздел", () => {
    expect(slotManagedBy({ instructorUserId: "u1" }, { userId: "u1", canEdit: false })).toBe(true);
    expect(slotManagedBy({ instructorUserId: "u2" }, { userId: "u1", canEdit: false })).toBe(false);
    expect(slotManagedBy({ instructorUserId: "u2" }, { userId: "u1", canEdit: true })).toBe(true);
    expect(slotManagedBy({ instructorUserId: null }, { userId: null, canEdit: true })).toBe(false);
  });
});

describe("отмена занятия", () => {
  const future = {
    status: "SCHEDULED" as const,
    startsAt: new Date("2026-12-08T18:00:00.000Z"),
    capacity: 10,
    bookedSeats: 1,
  };

  it("до начала — можно, после — нет (найдено живым прогоном)", () => {
    expect(slotCancellable(future, NOW)).toBe(true);
    expect(slotCancellable({ ...future, startsAt: new Date("2026-12-04T07:00:00.000Z") }, NOW)).toBe(false);
    expect(slotCancellable({ ...future, status: "CANCELLED" }, NOW)).toBe(false);
  });
});
