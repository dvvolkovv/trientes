import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Поле выбора файла показывает человеку то, что написал **браузер**: «Choose
 * File · No file chosen» на русском экране (живой обход 19 декабря, карточка
 * предприятия) или подпись на языке системы — и ни то, ни другое не наш язык.
 * Ширину его тоже не унять: поле не сжимается ниже своей подписи и уезжает за
 * край узкого экрана (находка CC о бумагах предприятия на 280 px).
 *
 * Поэтому поле всегда спрятано, а нажатие ему передаёт наша кнопка —
 * `FilePicker` либо своя разметка с `hidden`/`sr-only` рядом (приём слайса HD).
 */

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (full.endsWith(".tsx")) out.push(full);
  }
  return out;
}

describe("поле выбора файла", () => {
  it("нигде не показано системным полем", () => {
    const bad: string[] = [];
    for (const file of walk("src")) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, i) => {
        if (!line.includes('type="file"')) return;
        const near = lines.slice(Math.max(0, i - 8), i + 12).join("\n");
        if (!/hidden|sr-only/.test(near)) bad.push(`${file}:${i + 1}`);
      });
    }
    expect(bad).toEqual([]);
  });
});
