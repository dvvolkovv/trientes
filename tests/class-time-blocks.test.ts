import { describe, expect, it } from "vitest";
import {
  blockMinutes,
  blockProblem,
  blockTemplate,
  clockMinutes,
  dayRuns,
  overlappingDays,
  plannedCount,
  weekSummary,
} from "@/lib/classes/time-blocks";

describe("время занятий блоками (слайс IY)", () => {
  it("читает часы и считает длительность из «с — до»", () => {
    expect(clockMinutes("9:05")).toBe(545);
    expect(clockMinutes("24:00")).toBeNull();
    expect(blockMinutes({ from: "18:30", to: "19:30" })).toBe(60);
    expect(blockMinutes({ from: "19:30", to: "18:30" })).toBeNull();
  });

  it("называет беду блока по порядку", () => {
    expect(blockProblem({ days: [], from: "18:30", to: "19:30", seats: "12" })).toBe("days_empty");
    expect(blockProblem({ days: ["mon"], from: "18", to: "19:30", seats: "12" })).toBe("time_invalid");
    expect(blockProblem({ days: ["mon"], from: "19:30", to: "19:30", seats: "12" })).toBe("end_before_start");
    expect(blockProblem({ days: ["mon"], from: "18:30", to: "19:30", seats: "0" })).toBe("seats_invalid");
    expect(blockProblem({ days: ["mon"], from: "18:30", to: "19:30", seats: "12" })).toBeNull();
  });

  it("находит пересечения только внутри одного дня", () => {
    const blocks = [
      { days: ["mon", "tue"] as const, from: "18:00", to: "19:00", seats: "10" },
      { days: ["tue"] as const, from: "18:30", to: "19:30", seats: "10" },
      { days: ["mon"] as const, from: "19:00", to: "20:00", seats: "10" },
    ].map((b) => ({ ...b, days: [...b.days] }));
    expect(overlappingDays(blocks)).toEqual(["tue"]);
  });

  it("сжимает подряд идущие дни", () => {
    expect(dayRuns(["fri", "mon", "tue", "wed", "thu"])).toEqual([["mon", "fri"]]);
    expect(dayRuns(["mon", "wed"])).toEqual([
      ["mon", "mon"],
      ["wed", "wed"],
    ]);
    expect(dayRuns(["sat", "sun"])).toEqual([["sat", "sun"]]);
  });

  it("шаблон «будни и выходные» — два блока, и считается число занятий", () => {
    const split = blockTemplate("split");
    expect(split).toHaveLength(2);
    expect(plannedCount(split, 4)).toBe(28);
  });

  it("неделя одной строкой — в поясе занятия", () => {
    const tz = "Europe/Vienna";
    // 28.12.2026 — понедельник; 18:30 в Вене это 17:30 UTC.
    const at = (d: number, h: number, m: number, dur: number) => {
      const s = new Date(Date.UTC(2026, 11, d, h, m));
      return { startsAt: s, endsAt: new Date(s.getTime() + dur * 60_000), timezone: tz };
    };
    const rows = weekSummary([
      at(28, 17, 30, 60),
      at(29, 17, 30, 60),
      at(30, 17, 30, 60),
      at(31, 17, 30, 60),
      at(32, 17, 30, 60), // 1 января, пятница
      at(33, 9, 0, 90), // суббота 10:00
      at(34, 9, 0, 90), // воскресенье 10:00
    ]);
    expect(rows).toEqual([
      { runs: [["mon", "fri"]], from: "18:30", to: "19:30" },
      { runs: [["sat", "sun"]], from: "10:00", to: "11:30" },
    ]);
  });
});
