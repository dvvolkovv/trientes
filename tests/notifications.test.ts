import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  NOTIFY_SOURCES,
  SOURCE_ICON,
  isNotifySource,
  isUrgentSource,
  sourceLabelKey,
  type NotifySource,
} from "@/lib/notifications/sources";
import {
  channelVerdict,
  dayStart,
  formatClock,
  inQuietHours,
  insideWindow,
  localMinutes,
  parseClock,
  parseDailyLimit,
} from "@/lib/notifications/rules";
import en from "../messages/en.json";

const quiet = (over: Partial<Parameters<typeof channelVerdict>[1]> = {}) => ({
  timezone: "Europe/Prague",
  quietFrom: 22 * 60,
  quietTo: 7 * 60,
  dailyLimit: null,
  ...over,
});

describe("реестр источников", () => {
  it("у каждого источника есть знак и подпись во всех языках", () => {
    const dir = path.join(process.cwd(), "messages");
    const locales = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
    for (const source of NOTIFY_SOURCES) {
      expect(SOURCE_ICON[source], source).toBeTruthy();
      const key = sourceLabelKey(source);
      expect(key).toBe(`notifications.source.${source}`);
      for (const file of locales) {
        const data = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")) as Record<string, any>;
        expect(data.notifications?.source?.[source], `${file}:${source}`).toBeTruthy();
      }
    }
  });

  it("подписей для исчезнувших источников нет", () => {
    const labels = Object.keys((en as any).notifications.source);
    expect(labels.sort()).toEqual([...NOTIFY_SOURCES].sort());
  });

  it("срочными считаются только безопасность и деньги", () => {
    expect(NOTIFY_SOURCES.filter(isUrgentSource)).toEqual(["account", "orders"]);
  });

  it("чужое значение источником не считается", () => {
    expect(isNotifySource("account")).toBe(true);
    expect(isNotifySource("nope")).toBe(false);
    expect(isNotifySource(null)).toBe(false);
  });
});

describe("тихие часы", () => {
  it("окно через полночь — одно окно, а не два", () => {
    expect(insideWindow(23 * 60, 22 * 60, 7 * 60)).toBe(true);
    expect(insideWindow(3 * 60, 22 * 60, 7 * 60)).toBe(true);
    expect(insideWindow(12 * 60, 22 * 60, 7 * 60)).toBe(false);
  });

  it("окно внутри суток работает обычным сравнением", () => {
    expect(insideWindow(13 * 60, 9 * 60, 18 * 60)).toBe(true);
    expect(insideWindow(20 * 60, 9 * 60, 18 * 60)).toBe(false);
  });

  it("пустое окно окном не является", () => {
    expect(insideWindow(10 * 60, 9 * 60, 9 * 60)).toBe(false);
  });

  it("считаются в поясе человека, а не сервера", () => {
    // 23:30 UTC — это 00:30 в Праге, то есть ночь.
    const at = new Date("2026-12-14T23:30:00Z");
    expect(inQuietHours(quiet(), at)).toBe(true);
    // Тот же миг в Нью-Йорке — 18:30, то есть вечер.
    expect(inQuietHours(quiet({ timezone: "America/New_York" }), at)).toBe(false);
  });

  it("без пояса тихих часов нет вовсе", () => {
    const at = new Date("2026-12-14T23:30:00Z");
    expect(inQuietHours(quiet({ timezone: null }), at)).toBe(false);
  });

  it("без окна тихих часов нет", () => {
    const at = new Date("2026-12-14T23:30:00Z");
    expect(inQuietHours(quiet({ quietFrom: null, quietTo: null }), at)).toBe(false);
  });

  it("местные минуты считаются по платформе", () => {
    expect(localMinutes(new Date("2026-12-14T23:30:00Z"), "Europe/Prague")).toBe(30);
    expect(localMinutes(new Date("2026-06-14T23:30:00Z"), "Europe/Prague")).toBe(90);
  });
});

describe("решение о каналах", () => {
  const night = new Date("2026-12-14T23:30:00Z");
  const day = new Date("2026-12-14T12:00:00Z");

  it("срочное не глушится ни ночью, ни пределом", () => {
    for (const source of ["account", "orders"] as NotifySource[]) {
      expect(channelVerdict(source, quiet({ dailyLimit: 1 }), 99, night)).toEqual({ send: true });
    }
  });

  it("ночью несрочное в каналы не уходит", () => {
    expect(channelVerdict("promos", quiet(), 0, night)).toEqual({
      send: false,
      reason: "quiet_hours",
    });
  });

  it("днём предел считается по доставленному", () => {
    expect(channelVerdict("messages", quiet({ dailyLimit: 3 }), 2, day)).toEqual({ send: true });
    expect(channelVerdict("messages", quiet({ dailyLimit: 3 }), 3, day)).toEqual({
      send: false,
      reason: "daily_limit",
    });
  });

  it("без предела число доставленных ничего не меняет", () => {
    expect(channelVerdict("company", quiet({ dailyLimit: null }), 500, day)).toEqual({ send: true });
  });

  it("тихие часы старше предела: ночью причина — ночь", () => {
    expect(channelVerdict("company", quiet({ dailyLimit: 1 }), 9, night)).toEqual({
      send: false,
      reason: "quiet_hours",
    });
  });
});

describe("сутки предела", () => {
  it("начало суток берётся в поясе человека", () => {
    const at = new Date("2026-12-14T23:30:00Z"); // 00:30 15 декабря в Праге
    expect(dayStart(at, "Europe/Prague").toISOString()).toBe("2026-12-14T23:00:00.000Z");
  });

  it("без пояса — календарные сутки UTC", () => {
    const at = new Date("2026-12-14T23:30:00Z");
    expect(dayStart(at, null).toISOString()).toBe("2026-12-14T00:00:00.000Z");
  });

  it("негодная зона не выдумывает смещение", () => {
    const at = new Date("2026-12-14T23:30:00Z");
    expect(dayStart(at, "Nowhere/Nothing").toISOString()).toBe("2026-12-14T00:00:00.000Z");
  });
});

describe("разбор полей формы", () => {
  it("часы принимаются в виде ЧЧ:ММ", () => {
    expect(parseClock("22:00")).toBe(22 * 60);
    expect(parseClock("7:30")).toBe(7 * 60 + 30);
    expect(parseClock("")).toBe(null);
    expect(parseClock(null)).toBe(null);
  });

  it("мусор и невозможное время отвергаются вслух", () => {
    expect(parseClock("ночью")).toBe("invalid");
    expect(parseClock("25:00")).toBe("invalid");
    expect(parseClock("22:70")).toBe("invalid");
  });

  it("обратное превращение возвращает ту же строку", () => {
    expect(formatClock(22 * 60)).toBe("22:00");
    expect(formatClock(7 * 60 + 5)).toBe("07:05");
    expect(formatClock(null)).toBe("");
  });

  it("предел принимает только вилку ТЗ", () => {
    expect(parseDailyLimit("3")).toBe(3);
    expect(parseDailyLimit("")).toBe(null);
    expect(parseDailyLimit("0")).toBe("invalid");
    expect(parseDailyLimit("6")).toBe("invalid");
    expect(parseDailyLimit("много")).toBe("invalid");
  });
});

describe("единственная дверь", () => {
  const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

  it("каждый вызов notifyUser несёт источник", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.tsx?$/.test(entry.name)) files.push(full);
      }
    };
    walk(path.join(process.cwd(), "src"));
    const offenders: string[] = [];
    for (const file of files) {
      const text = fs.readFileSync(file, "utf8");
      for (const m of text.matchAll(/notifyUser\(\{([^}]*)/g)) {
        if (!/source:/.test(m[1])) offenders.push(path.relative(process.cwd(), file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it("дневной предел считает только несрочные прерывания", () => {
    const notify = read("src/lib/notify.ts");
    // Срочное идёт сверх предела и его не расходует: иначе весть о деньгах тихо
    // отбирала бы у человека его же настройку (поймано живым прогоном GH).
    expect(notify).toMatch(/source: \{ notIn: \[\.\.\.URGENT_SOURCES\] \}/);
  });

  it("запись в ленту живёт в самом notifyUser, а не у вызывающих", () => {
    const notify = read("src/lib/notify.ts");
    expect(notify).toContain("prisma.userNotification.create");
    // Второго автора у ленты нет: больше её никто не пишет.
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.tsx?$/.test(entry.name)) files.push(full);
      }
    };
    walk(path.join(process.cwd(), "src"));
    const writers = files.filter((f) => {
      const text = fs.readFileSync(f, "utf8");
      return /userNotification\.create/.test(text);
    });
    expect(writers.map((f) => path.relative(process.cwd(), f))).toEqual(["src/lib/notify.ts"]);
  });
});
