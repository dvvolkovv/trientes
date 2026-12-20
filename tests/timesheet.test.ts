import { describe, it, expect } from "vitest";
import fs from "node:fs";
import {
  computeAccrual,
  contractDaysInMonth,
  monthDays,
  parseDuration,
  parseWorkEntry,
  resolveMonth,
  shiftMonth,
  splitMinutes,
  totalsOf,
  TIMESHEET_SOURCES,
  WORK_NOTE_MAX,
  type TimesheetFact,
} from "@/lib/hr/timesheet";
import { timesheetCsv, TIMESHEET_COLUMNS } from "@/lib/hr/csv";
import { COMPANY_MODULES, enabledModules } from "@/lib/modules/registry";
import { timesheetEnabled } from "@/lib/hr/gate";
import { COMPANY_TILES } from "@/lib/cabinet/company-nav";

function fact(over: Partial<TimesheetFact> = {}): TimesheetFact {
  return { source: "manual", day: "2026-12-01", minutes: 60, amount: null, label: "", ...over };
}

describe("табель: свёртка фактов", () => {
  it("трудодень — календарный день с хотя бы одним фактом, а не число фактов", () => {
    const totals = totalsOf([
      fact({ day: "2026-12-01", minutes: 60 }),
      fact({ day: "2026-12-01", source: "task", minutes: null }),
      fact({ day: "2026-12-02", source: "class", minutes: 90 }),
    ]);
    expect(totals.workDays).toBe(2);
    expect(totals.minutes).toBe(150);
  });

  it("факты без длительности считаются числом, а не нулём часов", () => {
    const totals = totalsOf([
      fact({ source: "task", minutes: null }),
      fact({ source: "order", minutes: null }),
      fact({ source: "sale", minutes: null, amount: 120 }),
    ]);
    expect(totals.minutes).toBe(0);
    expect(totals.factsWithoutDuration).toBe(3);
    expect(totals.salesTotal).toBe(120);
  });

  it("считает источники порознь", () => {
    const totals = totalsOf([
      fact({ source: "class", minutes: 60 }),
      fact({ source: "class", minutes: 60 }),
      fact({ source: "task", minutes: null }),
      fact({ source: "order", minutes: null }),
      fact({ source: "sale", minutes: null, amount: 10 }),
    ]);
    expect([totals.classes, totals.tasks, totals.orders, totals.sales]).toEqual([2, 1, 1, 1]);
  });
});

describe("табель: начисление по ставке", () => {
  const base = { rateCurrency: "EUR", totals: totalsOf([fact({ minutes: 150 })]), fullMonth: true };

  it("часовая ставка умножается на часы", () => {
    const res = computeAccrual({ ...base, rateAmount: 20, rateUnit: "HOUR" });
    expect(res.amount).toBe(50);
    expect(res.basis).toEqual({ minutes: 150 });
  });

  it("часов нет — начисления нет, и причина названа", () => {
    const totals = totalsOf([fact({ source: "task", minutes: null })]);
    const res = computeAccrual({ ...base, totals, rateAmount: 20, rateUnit: "HOUR" });
    expect(res.amount).toBeNull();
    expect(res.blocker).toBe("no_hours");
  });

  it("дневная ставка умножается на трудодни", () => {
    const totals = totalsOf([fact({ day: "2026-12-01" }), fact({ day: "2026-12-02" })]);
    const res = computeAccrual({ ...base, totals, rateAmount: 100, rateUnit: "DAY" });
    expect(res.amount).toBe(200);
  });

  it("месячный оклад за полный месяц — ставка целиком", () => {
    const res = computeAccrual({ ...base, rateAmount: 2500, rateUnit: "MONTH" });
    expect(res.amount).toBe(2500);
  });

  it("месячный оклад за неполный месяц по дням НЕ делится", () => {
    const res = computeAccrual({ ...base, rateAmount: 2500, rateUnit: "MONTH", fullMonth: false });
    expect(res.amount).toBeNull();
    expect(res.blocker).toBe("partial_month");
  });

  it("процент с продаж берётся от суммы чеков", () => {
    const totals = totalsOf([fact({ source: "sale", minutes: null, amount: 1000 })]);
    const res = computeAccrual({ ...base, totals, rateAmount: 7.5, rateUnit: "PERCENT" });
    expect(res.amount).toBe(75);
    expect(res.basis).toEqual({ salesTotal: 1000 });
  });

  it("продаж нет — процент не считается", () => {
    const res = computeAccrual({ ...base, rateAmount: 5, rateUnit: "PERCENT" });
    expect(res.blocker).toBe("no_sales");
  });

  it("ставки нет — начисления нет (ноль ставкой не является)", () => {
    expect(computeAccrual({ ...base, rateAmount: null, rateUnit: "HOUR" }).blocker).toBe("no_rate");
    expect(computeAccrual({ ...base, rateAmount: 0, rateUnit: "HOUR" }).blocker).toBe("no_rate");
    expect(computeAccrual({ ...base, rateAmount: 10, rateCurrency: null, rateUnit: "HOUR" }).blocker).toBe("no_rate");
  });
});

describe("табель: месяц и дни договора", () => {
  it("знает длину месяца, включая февраль високосного года", () => {
    expect(monthDays("2026-12")).toEqual({ fromDay: "2026-12-01", toDay: "2026-12-31", days: 31 });
    expect(monthDays("2026-02").days).toBe(28);
    expect(monthDays("2028-02").days).toBe(29);
  });

  it("соседний месяц переходит через год", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  });

  it("негодный месяц читается как текущий, а не как пустой экран", () => {
    expect(resolveMonth("2026-13", "2026-12-20")).toBe("2026-12");
    expect(resolveMonth("nonsense", "2026-12-20")).toBe("2026-12");
    expect(resolveMonth(null, "2026-12-20")).toBe("2026-12");
    expect(resolveMonth("2026-07", "2026-12-20")).toBe("2026-07");
  });

  it("договор, действовавший весь месяц, считается полным", () => {
    const span = contractDaysInMonth({ month: "2026-12", startDay: "2026-01-10", lastDay: null });
    expect(span).toEqual({ days: 31, fullMonth: true, active: true });
  });

  it("договор с середины месяца — неполный, и дни названы числом", () => {
    const span = contractDaysInMonth({ month: "2026-12", startDay: "2026-12-15", lastDay: null });
    expect(span.days).toBe(17);
    expect(span.fullMonth).toBe(false);
  });

  it("договор, закончившийся до месяца, в табель не попадает", () => {
    const span = contractDaysInMonth({ month: "2026-12", startDay: "2026-01-01", lastDay: "2026-11-30" });
    expect(span.active).toBe(false);
  });

  it("договор, начавшийся после месяца, в табель не попадает", () => {
    const span = contractDaysInMonth({ month: "2026-12", startDay: "2027-02-01", lastDay: null });
    expect(span.active).toBe(false);
  });
});

describe("табель: разбор отметки", () => {
  it("принимает день месяца, минуты и примечание", () => {
    const res = parseWorkEntry({ day: "2026-12-05", minutes: 480, note: " подмена " }, "2026-12");
    expect(res).toEqual({ ok: true, value: { day: "2026-12-05", minutes: 480, note: "подмена" } });
  });

  it("день из другого месяца не принимается: отметка уехала бы в невидимый месяц", () => {
    const res = parseWorkEntry({ day: "2026-11-30", minutes: 60 }, "2026-12");
    expect(res).toEqual({ ok: false, reason: "day_out_of_month" });
  });

  it("ноль и больше суток отметкой не являются", () => {
    expect(parseWorkEntry({ day: "2026-12-05", minutes: 0 }, "2026-12").ok).toBe(false);
    expect(parseWorkEntry({ day: "2026-12-05", minutes: 1441 }, "2026-12").ok).toBe(false);
    expect(parseWorkEntry({ day: "2026-12-05", minutes: 1440 }, "2026-12").ok).toBe(true);
  });

  it("длинное примечание отвергается вслух", () => {
    const res = parseWorkEntry({ day: "2026-12-05", minutes: 60, note: "x".repeat(WORK_NOTE_MAX + 1) }, "2026-12");
    expect(res).toEqual({ ok: false, reason: "note_too_long" });
  });

  it("негодный день отвергается", () => {
    expect(parseWorkEntry({ day: "05.12.2026", minutes: 60 }, "2026-12").ok).toBe(false);
  });
});

describe("табель: одно поле длительности", () => {
  it("дробное — часы, целое до суток — часы, большое — минуты", () => {
    expect(parseDuration("1.5")).toBe(90);
    expect(parseDuration("1,5")).toBe(90);
    expect(parseDuration("8")).toBe(480);
    expect(parseDuration("90")).toBe(90);
    expect(parseDuration("24")).toBe(1440);
  });

  it("мусор и ноль не принимаются", () => {
    expect(parseDuration("")).toBeNull();
    expect(parseDuration("0")).toBeNull();
    expect(parseDuration("-2")).toBeNull();
    expect(parseDuration("полдня")).toBeNull();
  });

  it("часы и минуты раскладываются для экрана", () => {
    expect(splitMinutes(95)).toEqual({ hours: 1, minutes: 35 });
    expect(splitMinutes(0)).toEqual({ hours: 0, minutes: 0 });
  });
});

describe("табель: выгрузка", () => {
  it("несёт BOM, английские заголовки и строку итога на человека", () => {
    const csv = timesheetCsv({
      month: "2026-12",
      tz: "Europe/Vienna",
      mixedTz: false,
      people: [
        {
          userId: "u1",
          username: "anna",
          name: "Anna Petrova",
          contractId: "c1",
          contractNumber: 1,
          position: "Cashier",
          rateAmount: 20,
          rateCurrency: "EUR",
          rateUnit: "HOUR",
          contractDays: 31,
          fullMonth: true,
          facts: [fact({ minutes: 120, note: "подмена" })],
          totals: totalsOf([fact({ minutes: 120 })]),
          accrual: computeAccrual({
            rateAmount: 20,
            rateCurrency: "EUR",
            rateUnit: "HOUR",
            totals: totalsOf([fact({ minutes: 120 })]),
            fullMonth: true,
          }),
          truncated: false,
        },
      ],
    });
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toContain(TIMESHEET_COLUMNS.join(","));
    expect(csv).toContain("fact");
    expect(csv).toContain("total");
    expect(csv).toContain("40");
  });
});

describe("табель: модуль и плитка", () => {
  it("модуль персонала требует бухгалтерии — так в ТЗ", () => {
    const hr = COMPANY_MODULES.find((m) => m.key === "hr");
    expect(hr?.requires).toEqual([{ kind: "module", any: ["accounting"] }]);
  });

  it("модуль включён сам, пока владелец его не выключил", () => {
    expect(enabledModules([], {})).toContain("hr");
    expect(enabledModules([], { hr: false })).not.toContain("hr");
  });

  it("выключенная бухгалтерия гасит табель, а не только подпись плитки", () => {
    // Живой прогон HL поймал это сразу: `enabledModules` зависимостей не знает — она
    // отвечает «включён ли», а «работает ли» отвечает `moduleBlocker`. Без второй
    // проверки прямой адрес раздела открывался у предприятия без бухгалтерии (дыра BA).
    const row = { activities: ["goods"], moduleOverrides: {}, kybStatus: null };
    expect(timesheetEnabled(row)).toBe(true);
    expect(timesheetEnabled({ ...row, moduleOverrides: { accounting: false } })).toBe(false);
    expect(timesheetEnabled({ ...row, moduleOverrides: { hr: false } })).toBe(false);
  });

  it("плитка табеля охраняется отчётами, а не кадрами: начисление это деньги", () => {
    const tile = COMPANY_TILES.find((t) => t.key === "timesheet");
    expect(tile?.section).toBe("reports");
    expect(tile?.module).toBe("hr");
  });
});

describe("табель: слова", () => {
  const en = JSON.parse(fs.readFileSync("messages/en.json", "utf8")) as Record<string, Record<string, unknown>>;
  const ns = en.cabinetTimesheet as Record<string, Record<string, string>>;

  it("у каждого источника факта есть подпись", () => {
    for (const source of TIMESHEET_SOURCES) expect(ns.source[source], source).toBeTruthy();
  });

  it("у каждой причины «начисления нет» есть слова", () => {
    for (const blocker of ["no_rate", "no_hours", "no_days", "no_sales", "partial_month"]) {
      expect(ns.accrualNone[blocker], blocker).toBeTruthy();
    }
  });

  it("у каждого кода отказа есть слова", () => {
    for (const reason of [
      "unauth",
      "forbidden",
      "not_found",
      "module_off",
      "day_invalid",
      "day_out_of_month",
      "minutes_invalid",
      "note_too_long",
      "no_contract",
    ]) {
      expect(ns.error[reason], reason).toBeTruthy();
    }
  });

  it("у новой единицы ставки есть слова там же, где у прежних", () => {
    const emp = en.employment as Record<string, Record<string, string>>;
    for (const unit of ["HOUR", "DAY", "MONTH", "PERCENT"]) expect(emp.rateUnit[unit], unit).toBeTruthy();
  });

  it("у модуля есть название на экране модулей", () => {
    const mod = (en.business as Record<string, Record<string, Record<string, string>>>).modules;
    expect(mod.module.hr).toBeTruthy();
  });
});
