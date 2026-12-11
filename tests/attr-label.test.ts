import { describe, expect, it } from "vitest";
import { attrOptionLabel, attrUnitLabel, type AttrTranslator } from "@/lib/products/attr-label";

/**
 * Переводчик как его отдаёт next-intl: вызов за отсутствующей строкой **бросает**, и
 * ровно поэтому спрашивать надо `has()`. Фикстура повторяет это поведение — иначе тест
 * прошёл бы и у кода, который снова ловит исключение.
 */
function translator(dict: Record<string, string>): AttrTranslator {
  const t = ((key: string) => {
    if (!(key in dict)) throw new Error(`MISSING_MESSAGE: ${key}`);
    return dict[key];
  }) as AttrTranslator;
  t.has = (key: string) => key in dict;
  return t;
}

describe("значение характеристики словами", () => {
  it("ключ закрытого списка печатается словами", () => {
    const t = translator({ "attrOption.level.beginner": "начальный" });
    expect(attrOptionLabel(t, "level", "beginner")).toBe("начальный");
  });

  it("свободное значение продавца печатается как есть и ничего не бросает", () => {
    const t = translator({});
    expect(attrOptionLabel(t, "bringWith", "Коврик и полотенце")).toBe("Коврик и полотенце");
  });

  it("единица шаблона переводится, незнакомая остаётся как есть", () => {
    const t = translator({ "attrUnit.min": "мин" });
    expect(attrUnitLabel(t, "min")).toBe("мин");
    expect(attrUnitLabel(t, "страховок")).toBe("страховок");
  });

  it("словарь спрашивается вопросом, а не исключением", () => {
    let thrown = 0;
    const base = translator({});
    const t = ((key: string) => {
      thrown += 1;
      return base(key);
    }) as AttrTranslator;
    t.has = base.has;
    attrOptionLabel(t, "bringWith", "своё");
    attrUnitLabel(t, "своё");
    expect(thrown).toBe(0);
  });
});
