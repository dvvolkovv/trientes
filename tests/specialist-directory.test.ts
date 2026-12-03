import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import {
  DIRECTORY_LIMIT,
  orderDirectory,
  parseSkillFilter,
  skillCounts,
} from "../src/lib/specialists/directory";
import { SPECIALIST_SKILLS } from "../src/lib/specialists/skills";
import { CABINET_TILES } from "../src/lib/cabinet/personal-nav";

describe("отбор каталога по профессии", () => {
  it("принимает только ключи реестра", () => {
    expect(parseSkillFilter("plumber")).toBe("plumber");
    for (const key of SPECIALIST_SKILLS) expect(parseSkillFilter(key)).toBe(key);
  });

  // Выдуманный ключ — это «без отбора», а не пустой список: ссылку правят
  // руками, и пустая страница читалась бы как «таких мастеров нет».
  it("выдуманный ключ отбором не считается", () => {
    expect(parseSkillFilter("sorcerer")).toBeNull();
    expect(parseSkillFilter("")).toBeNull();
    expect(parseSkillFilter(null)).toBeNull();
    expect(parseSkillFilter(42)).toBeNull();
    expect(parseSkillFilter(["plumber"])).toBeNull();
  });
});

describe("порядок каталога", () => {
  const rows = [
    { id: "a", duty: "busy" as const },
    { id: "b", duty: "free" as const },
    { id: "c", duty: "off_schedule" as const },
    { id: "d", duty: "free" as const },
    { id: "e", duty: "unknown" as const },
  ];

  it("свободные сейчас идут первыми", () => {
    expect(orderDirectory(rows).map((r) => r.id)).toEqual(["b", "d", "a", "c", "e"]);
  });

  // Устойчивость: внутри группы остаётся порядок базы (по свежести профиля).
  // Иначе одна и та же выборка показывалась бы каждый раз по-своему.
  it("внутри группы порядок не переставляется", () => {
    const free = orderDirectory(rows).filter((r) => r.duty === "free");
    expect(free.map((r) => r.id)).toEqual(["b", "d"]);
    const rest = orderDirectory(rows).filter((r) => r.duty !== "free");
    expect(rest.map((r) => r.id)).toEqual(["a", "c", "e"]);
  });

  it("ничего не теряет и не плодит", () => {
    expect(orderDirectory(rows)).toHaveLength(rows.length);
    expect(orderDirectory([])).toEqual([]);
  });
});

describe("числа профессий", () => {
  it("считает человека в каждой его профессии", () => {
    const counts = skillCounts([
      { skills: ["plumber", "electrician"] },
      { skills: ["plumber"] },
      { skills: [] },
    ]);
    expect(counts.plumber).toBe(2);
    expect(counts.electrician).toBe(1);
  });

  // Ноль в словарь не пишем: по словарю рисуются плитки, и плитка с нулём
  // вела бы в пустой список (правило «обманка хуже отказа», BI).
  it("профессии без специалистов в словаре нет", () => {
    const counts = skillCounts([{ skills: ["plumber"] }]);
    expect(counts.tiler).toBeUndefined();
    expect(Object.keys(counts)).toEqual(["plumber"]);
  });

  it("повтор профессии у одного человека считается один раз", () => {
    expect(skillCounts([{ skills: ["plumber", "plumber"] }]).plumber).toBe(1);
  });
});

describe("слова каталога", () => {
  const dir = (en as unknown as { proDirectory: Record<string, string> }).proDirectory;

  it("у каждой подписи есть строка", () => {
    for (const key of [
      "metaTitle",
      "title",
      "subtitle",
      "openMap",
      "becomePro",
      "skillsHeading",
      "all",
      "emptyAll",
      "emptySkill",
      "emptyHint",
      "showAll",
      "truncated",
      "notesHeading",
      "orderNote",
      "whereNote",
      "orderSoonNote",
      "mapFilter",
      "mapFilterClear",
    ]) {
      expect(typeof dir[key], key).toBe("string");
    }
  });

  // Усечение называется вслух (правило BK): в строке обязаны быть оба числа,
  // иначе «показаны первые» не говорит, сколько осталось.
  it("строка усечения называет оба числа", () => {
    expect(dir.truncated).toContain("{shown}");
    expect(dir.truncated).toContain("{total}");
  });

  it("строка отбора над картой называет профессию", () => {
    expect(dir.mapFilter).toContain("{skill}");
  });
});

describe("дверь в каталог", () => {
  // Жалоба владельца 3 декабря была именно про это: «нет иконки, через которую
  // можно нанимать специалистов». Плитка ведёт наружу кабинета — каталог
  // публичный и читается без входа.
  it("плитка «найти специалиста» стоит в кабинете и ведёт в каталог", () => {
    const tile = CABINET_TILES.find((t) => t.key === "findPro");
    expect(tile).toBeDefined();
    expect(tile!.path).toBe("pro");
    expect(tile!.external).toBe(true);
    expect(tile!.staffOnly).toBeUndefined();
  });

  it("потолок страницы — число, а не обещание", () => {
    expect(DIRECTORY_LIMIT).toBeGreaterThan(0);
  });
});
