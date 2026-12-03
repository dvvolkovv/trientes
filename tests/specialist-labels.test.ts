import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import { SPECIALIST_SKILLS } from "../src/lib/specialists/skills";
import { DAY_KEYS, SLOT_KEYS, SLOT_HOURS } from "../src/lib/specialists/availability";

/**
 * Граница слов слайса DB (приём `merchant-labels.test.ts`): у каждого ключа
 * реестра есть фраза, и фраз для исчезнувших ключей не остаётся.
 *
 * Живые прогоны проекта уже дважды ловили код на экране вместо слов
 * (`TASK_CREATED` в BF, `SLIDES` в CE) — тут это не компилируется мимо.
 */
const skills = (en as unknown as { specialist: { skill: Record<string, string> } }).specialist.skill;
const duty = (en as unknown as { specialist: { duty: Record<string, string> } }).specialist.duty;
const slots = (en as unknown as { specialist: { slot: Record<string, string> } }).specialist.slot;
const days = (en as unknown as { specialist: { day: Record<string, string> } }).specialist.day;
const daysShort = (en as unknown as { specialist: { dayShort: Record<string, string> } }).specialist
  .dayShort;

describe("слова профиля специалиста", () => {
  it("у каждой профессии есть подпись", () => {
    for (const key of SPECIALIST_SKILLS) {
      expect(typeof skills[key], key).toBe("string");
    }
  });

  it("подписей для исчезнувших профессий не остаётся", () => {
    const known = new Set<string>(SPECIALIST_SKILLS);
    for (const key of Object.keys(skills)) expect(known.has(key), key).toBe(true);
  });

  it("у каждого состояния есть свои слова — «занят» и «вне графика» разные", () => {
    for (const key of ["free", "busy", "off_schedule", "unknown"]) {
      expect(typeof duty[key], key).toBe("string");
    }
    expect(new Set(Object.values(duty)).size).toBe(4);
  });

  it("у каждой части суток и каждого дня есть подпись, в том числе короткая", () => {
    for (const key of SLOT_KEYS) expect(typeof slots[key], key).toBe("string");
    for (const key of DAY_KEYS) {
      expect(typeof days[key], key).toBe("string");
      expect(typeof daysShort[key], key).toBe("string");
      // Короткая подпись и есть короткая: в редакторе графика колонка узкая, и
      // полное имя дня в ней обрезалось бы (находка живого прогона BN).
      expect(daysShort[key].length).toBeLessThanOrEqual(5);
    }
  });

  it("части суток идут подряд и не перекрываются", () => {
    const ranges = SLOT_KEYS.map((k) => SLOT_HOURS[k]);
    for (const [from, to] of ranges) expect(from).toBeLessThan(to);
    for (let i = 1; i < ranges.length; i += 1) {
      expect(ranges[i]![0]).toBeGreaterThanOrEqual(ranges[i - 1]![1]);
    }
  });
});
