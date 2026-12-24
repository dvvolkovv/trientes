import { describe, expect, it } from "vitest";
import {
  CARD_STEPS,
  cardProgress,
  goalHref,
  parseCardGoal,
  parseCardStep,
  welcomeHref,
  type CardFacts,
} from "@/lib/person/card-steps";

const empty: CardFacts = {
  firstName: null,
  image: null,
  city: null,
  countryCode: null,
  interests: 0,
  notifyDailyLimit: null,
  pushSubscriptions: 0,
  visibility: null,
};

describe("мастер карточки: шаги из фактов", () => {
  it("пустая запись — ноль процентов и первым шагом имя", () => {
    const p = cardProgress(empty);
    expect(p.percent).toBe(0);
    expect(p.next).toBe("name");
  });

  it("пробелы именем не считаются", () => {
    expect(cardProgress({ ...empty, firstName: "  " }).done).not.toContain("name");
  });

  it("страна без города — место названо", () => {
    expect(cardProgress({ ...empty, countryCode: "AT" }).done).toContain("place");
  });

  it("умолчание видимости шагом не считается, названный уровень — считается", () => {
    expect(cardProgress({ ...empty, visibility: { bio: "PUBLIC" } }).done).not.toContain("visibility");
    expect(cardProgress({ ...empty, visibility: { city: "PRIVATE" } }).done).toContain("visibility");
  });

  it("пуш или названный предел закрывают шаг уведомлений", () => {
    expect(cardProgress({ ...empty, pushSubscriptions: 1 }).done).toContain("permissions");
    expect(cardProgress({ ...empty, notifyDailyLimit: 3 }).done).toContain("permissions");
  });

  it("всё заполнено — сто процентов и следующего шага нет", () => {
    const p = cardProgress({
      firstName: "Анна",
      image: "/uploads/avatars/x.png",
      city: "Вена",
      countryCode: "AT",
      interests: 2,
      notifyDailyLimit: 3,
      pushSubscriptions: 0,
      visibility: { name: "PUBLIC" },
    });
    expect(p.done).toEqual([...CARD_STEPS]);
    expect(p.percent).toBe(100);
    expect(p.next).toBeNull();
  });

  it("незнакомый шаг и цель отбором не считаются", () => {
    expect(parseCardStep("nonsense")).toBeNull();
    expect(parseCardStep("photo")).toBe("photo");
    expect(parseCardGoal("x")).toBeNull();
    expect(goalHref("biz", "ru")).toBe("/ru/cabinet/companies/new");
  });

  it("адрес мастера несёт возврат и цель, а свой кабинет возвратом не считает", () => {
    expect(welcomeHref("ru", "/ru/cabinet", null)).toBe("/ru/cabinet/welcome");
    expect(welcomeHref("ru", "/ru/product/tea", "buy")).toBe("/ru/cabinet/welcome?next=%2Fru%2Fproduct%2Ftea&goal=buy");
  });
});
