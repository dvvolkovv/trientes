import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Цвет, которым что-то покрашено, обязан быть заведён в теме.
 *
 * Tailwind 4 собирает классы из переменных `@theme`: имени там нет — класса не
 * существует вовсе, и элемент остаётся без цвета молча. Живой случай
 * 19.12.2026: `--color-popover` в мост shadcn не попал, и шторка выбора языка
 * висела **прозрачной** — сквозь неё читались ссылки подвала (жалоба
 * владельца). Там же нашёлся `text-muted-foreground`: подзаголовки мастера
 * запуска и модулей рисовались белым вместо приглушённого.
 *
 * Проверяем закрытый список семантических имён — тех самых, что проект заводит
 * сам. Палитру Tailwind (`text-red-500`, `bg-white/10`) не трогаем: она своя.
 */

const SEMANTIC = [
  "bg",
  "bg-tint",
  "card",
  "card-alt",
  "hairline",
  "foreground",
  "muted",
  "muted-strong",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "blue",
  "blue-foreground",
  "up",
  "down",
  "info",
  "background",
  "border",
  "input",
  "ring",
  "primary",
  "primary-foreground",
  "secondary",
  "secondary-foreground",
  "destructive",
  "destructive-foreground",
  "popover",
  "popover-foreground",
  // «Опасно» и «готово» — имена, которыми проза кабинета зовёт `down` и `up`. Их не было
  // в теме, и 32 файла рисовали предупреждения обычным цветом (найдено слайсом JQ).
  "danger",
  "success",
];

const PREFIXES = [
  "bg",
  "text",
  "border",
  "ring",
  "fill",
  "stroke",
  "divide",
  "outline",
  "shadow",
  "from",
  "via",
  "to",
  "decoration",
  "placeholder",
  "caret",
  "accent",
];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx|ts)$/.test(name)) out.push(p);
  }
  return out;
}

const css = readFileSync("src/app/globals.css", "utf-8");
const declared = new Set(
  [...css.matchAll(/--color-([a-z0-9-]+)\s*:/g)].map((m) => m[1]),
);

describe("цвета темы", () => {
  // Свой срок: тест обходит весь `src`, и под полной нагрузкой пяти секунд vitest ему не
  // хватает — та же цена, что у `json-ld` (CW) и `admin-groups` (GY).
  it("каждое семантическое имя, которым что-то покрашено, заведено в @theme", { timeout: 60_000 }, () => {
    const used = new Map<string, string>();
    const names = [...SEMANTIC].sort((a, b) => b.length - a.length);
    for (const file of walk("src")) {
      const src = readFileSync(file, "utf-8");
      for (const prefix of PREFIXES) {
        for (const name of names) {
          // Слева — граница слова или `:` модификатора (`hover:`, `md:`);
          // справа — конец имени, прозрачность (`/15`) или кавычка/пробел.
          const re = new RegExp(`(?:^|[\\s"'\`:\\[])${prefix}-${name}(?=[\\s"'\`\\]/]|$)`, "m");
          if (re.test(src) && !used.has(name)) used.set(name, `${prefix}-${name} (${file})`);
        }
      }
    }
    const missing = [...used.entries()]
      .filter(([name]) => !declared.has(name))
      .map(([, where]) => where);
    expect(missing, `цвет не заведён в globals.css: ${missing.join(", ")}`).toEqual([]);
  });

  it("сторож проверен образцом: отсутствующее имя видно", () => {
    expect(declared.has("popover")).toBe(true);
    expect(declared.has("muted-foreground")).toBe(true);
    expect(declared.has("nonexistent-color")).toBe(false);
  });
});
