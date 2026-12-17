import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Список монет рисуется один раз.
 *
 * Прежде он уходил посетителю дважды: таблицей `hidden md:block` для
 * компьютера и карточками `md:hidden` для телефона. Замер живой главной
 * 17.12.2026: 3,0 МБ разметки, 6352 элемента, из них около двух тысяч на
 * телефоне не показывались вовсе — человек платил за них трафиком, временем
 * ответа и работой процессора. Вторая разметка того же списка заводится легко
 * и незаметно (она и была заведена ради вида на узком экране), поэтому
 * граница стоит тестом, а не договорённостью.
 */
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

/**
 * Комментарии снимаются: пояснение к этой же починке называет прежние классы
 * словами и ловило само себя (та же ловушка, что у границы опроса в GA).
 */
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

describe("список монет: одна разметка на обе ширины", () => {
  it("второго компонента строки для телефона нет", () => {
    expect(existsSync(join(process.cwd(), "src/components/coin-card-mobile.tsx"))).toBe(false);
  });

  it("строки рисуются одним проходом", () => {
    const src = code("src/components/coin-list-client.tsx");
    const passes = src.match(/filtered\.map\(/g) ?? [];
    expect(passes.length, "строк столько же, сколько проходов по списку").toBe(1);
  });

  it("у списка нет ветки «только для компьютера» и «только для телефона»", () => {
    const src = code("src/components/coin-list-client.tsx");
    // `max-md:hidden` у шапки таблицы законно: заголовки сортировки на узком
    // экране не показывались никогда. Запрещено другое — прятать строки.
    expect(src).not.toContain("hidden md:block");
    expect(src).not.toMatch(/className="md:hidden/);
  });

  it("график строки берёт размер классом, а не парой атрибутов", () => {
    const src = code("src/components/coin-row.tsx");
    expect(src).toMatch(/<Sparkline[\s\S]{0,200}className=/);
    expect(src, "атрибуты width/height вернули бы вторую копию графика").not.toMatch(
      /<Sparkline[\s\S]{0,200}width=\{/,
    );
  });
});
