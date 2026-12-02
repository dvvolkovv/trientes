import { describe, expect, it } from "vitest";
import { hoursIcs } from "@/lib/share/hours-ics";
import type { WeekHours } from "@/lib/opening-hours";

const WEEK: WeekHours = {
  mon: { kind: "open", spans: [["08:00", "21:00"]] },
  tue: { kind: "open", spans: [["08:00", "12:00"], ["14:00", "21:00"]] },
  wed: { kind: "closed" },
  thu: { kind: "allday" },
  fri: { kind: "open", spans: [["20:00", "02:00"]] },
};

const base = {
  name: "Sangita",
  week: WEEK,
  timezone: "Europe/Vienna",
  address: "Fleischmarkt 16, 1010 Wien",
  url: "https://trientes.org/ru/companies/c1",
  // Суббота 28 ноября 2026, 10:00 UTC; субботы в расписании нет.
  now: new Date("2026-11-28T10:00:00Z"),
  uid: "c1",
  summary: (n: string) => `${n} работает`,
};

describe("часы работы в календарь", () => {
  it("без пояса календаря не делает вовсе", () => {
    expect(hoursIcs({ ...base, timezone: null })).toBeNull();
  });

  it("без расписания и при закрытой неделе — тоже", () => {
    expect(hoursIcs({ ...base, week: null })).toBeNull();
    expect(hoursIcs({ ...base, week: { mon: { kind: "closed" }, tue: { kind: "closed" } } })).toBeNull();
  });

  it("на каждый промежуток — своё недельное событие", () => {
    const ics = hoursIcs(base) ?? "";
    // 1 (пн) + 2 (вт) + 1 (чт) + 1 (пт) = 5; среда закрыта и события не даёт.
    expect(ics.match(/BEGIN:VEVENT/g)?.length).toBe(5);
    expect(ics).toContain("RRULE:FREQ=WEEKLY;BYDAY=MO");
    expect(ics).toContain("RRULE:FREQ=WEEKLY;BYDAY=TU");
    expect(ics).not.toContain("BYDAY=WE");
  });

  it("время привязано к поясу магазина, а не к UTC", () => {
    const ics = hoursIcs(base) ?? "";
    expect(ics).toContain("DTSTART;TZID=Europe/Vienna:20261130T080000");
    expect(ics).toContain("X-WR-TIMEZONE:Europe/Vienna");
    expect(ics).not.toMatch(/DTSTART[^\r\n]*T\d{6}Z/);
  });

  it("первое вхождение считается от сегодняшнего дня по месту", () => {
    const ics = hoursIcs(base) ?? "";
    // Сегодня суббота 28-го: понедельник — 30 ноября, четверг — 3 декабря,
    // пятница — 4-е. Прошедших дат в файле нет вовсе.
    expect(ics).toContain("DTSTART;TZID=Europe/Vienna:20261130T080000");
    expect(ics).toContain("DTSTART;TZID=Europe/Vienna:20261203T000000");
    expect(ics).toContain("DTSTART;TZID=Europe/Vienna:20261204T200000");
    expect(ics).not.toContain("202611 2");
  });

  it("промежуток через полночь кончается в следующие сутки", () => {
    const ics = hoursIcs(base) ?? "";
    expect(ics).toContain("DTEND;TZID=Europe/Vienna:20261205T020000");
  });

  it("круглосуточный день — сутки целиком", () => {
    const ics = hoursIcs({ ...base, week: { thu: { kind: "allday" } } }) ?? "";
    expect(ics).toContain("DTSTART;TZID=Europe/Vienna:20261203T000000");
    expect(ics).toContain("DTEND;TZID=Europe/Vienna:20261204T000000");
  });

  it("в событии адрес, ссылка на карточку и название", () => {
    const ics = hoursIcs(base) ?? "";
    expect(ics).toContain("SUMMARY:Sangita работает");
    expect(ics).toContain("LOCATION:Fleischmarkt 16\\, 1010 Wien");
    expect(ics).toContain("URL:https://trientes.org/ru/companies/c1");
  });

  it("негодный пояс не роняет, а отменяет календарь", () => {
    expect(hoursIcs({ ...base, timezone: "Europe/Nowhere" })).toBeNull();
  });

  it("строки кончаются CRLF, как велит формат", () => {
    const ics = hoursIcs(base) ?? "";
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });
});
