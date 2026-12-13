import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PERSON_FIELD_KEYS, VISIBILITY_LEVELS, parsePersonProfile } from "@/lib/person/profile";

/**
 * Граница подписей: поле без слов выходит на экран ключом (болезни DG, DJ, BF),
 * а код отказа без слов — надписью «не удалось сохранить» там, где человеку надо
 * понять, что именно он набрал не так (дефект, который AS чинил однажды).
 */
const en = JSON.parse(
  readFileSync(path.join(process.cwd(), "messages", "en.json"), "utf8"),
) as Record<string, any>;

describe("подписи личного профиля", () => {
  it("у каждого поля есть название", () => {
    for (const key of PERSON_FIELD_KEYS) {
      expect(en.cabinet.person.field[key]?.length ?? 0).toBeGreaterThan(1);
    }
  });

  it("слов для исчезнувших полей нет", () => {
    for (const key of Object.keys(en.cabinet.person.field)) {
      expect(PERSON_FIELD_KEYS as string[]).toContain(key);
    }
  });

  it("у каждого уровня видимости есть название", () => {
    for (const level of VISIBILITY_LEVELS) {
      expect(en.cabinet.person.level[level]?.length ?? 0).toBeGreaterThan(1);
    }
  });

  /**
   * Коды отказа собираются из самого разбора: список руками однажды отстал бы
   * от кода, и человек читал бы «не удалось сохранить» вместо причины.
   */
  it("у каждого кода отказа есть свои слова", () => {
    const bad: unknown[] = [
      null,
      { bio: "a".repeat(2001) },
      { bio: "см. example.org" },
      { city: "a".repeat(200) },
      { countryCode: "XYZ" },
      { languages: ["эльфийский"] },
      { languages: Array.from({ length: 13 }, (_, i) => ["ru", "en", "cs", "de", "fr", "es", "pt", "it", "pl", "tr", "ja", "ko", "zh"][i]) },
      { socials: [{ url: "http://t.me/x" }] },
      { socials: Array.from({ length: 9 }, (_, i) => ({ url: `https://t.me/u${i}` })) },
      { skills: ["a".repeat(200)] },
      { skills: Array.from({ length: 31 }, (_, i) => `Навык ${i}`) },
      { experience: [{ title: "", org: "X" }] },
      { experience: Array.from({ length: 21 }, (_, i) => ({ title: `Работа ${i}` })) },
      { education: [{ title: "", org: "X" }] },
      { education: Array.from({ length: 11 }, (_, i) => ({ title: `Учёба ${i}` })) },
      { certificates: [{ title: "", org: "X" }] },
      { certificates: Array.from({ length: 21 }, (_, i) => ({ title: `Бумага ${i}` })) },
      { portfolioUrl: "javascript:alert(1)" },
      { visibility: [] },
      { visibility: { bio: "НЕЧТО" } },
    ];
    const seen = new Set<string>(["unauth", "verify_first"]);
    for (const input of bad) {
      const r = parsePersonProfile(input);
      expect(r.ok).toBe(false);
      if (!r.ok) seen.add(r.reason);
    }
    for (const reason of seen) {
      expect(en.cabinet.person.errors[reason]?.length ?? 0).toBeGreaterThan(1);
    }
    // Все перечисленные выше отказы должны были случиться — иначе тест
    // проверяет меньше, чем думает.
    expect(seen.size).toBeGreaterThanOrEqual(20);
  });
});
