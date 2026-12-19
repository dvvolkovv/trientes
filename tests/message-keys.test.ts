import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Ключ, которого нет в словаре, выходит на экран **собой** — точечным путём
 * вроде `cabinetProducts.wholesale.unit` на месте подписи поля. Болезнь старая и
 * ловилась до сих пор только глазом живого прогона: ею болели единицы в DG,
 * причина отмены в DJ, код задачи в BF, ссылка на документ в EP. Этот тест
 * видит её раньше человека.
 *
 * Разбор простой нарочно: берём присваивания переводчика
 * (`const t = useTranslations("ns")`) и спрашиваем словарь о каждом `t("key")`
 * **ближайшего предыдущего** присваивания с тем же именем — в одном файле живут
 * несколько компонентов, и у каждого свой `t`.
 *
 * Область, названную переменной (`useTranslations(ns)` с пропсом — приём DN),
 * разобрать нечем, и такие вызовы тест пропускает: он сторож известного, а не
 * гадатель.
 */

const en = JSON.parse(readFileSync("messages/en.json", "utf8")) as Record<string, unknown>;

function hasKey(dotted: string): boolean {
  let node: unknown = en;
  for (const part of dotted.split(".")) {
    if (!node || typeof node !== "object") return false;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string" || Array.isArray(node);
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

/** Комментарии снимаем: пояснение к правилу называет ключи словами (урок GA). */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .split("\n")
    .map((l) => l.replace(/\/\/.*$/, ""))
    .join("\n");
}

type Hit = { file: string; line: number; key: string };

function scan(file: string): Hit[] {
  const src = stripComments(readFileSync(file, "utf8"));
  const assigns: { at: number; name: string; ns: string | null }[] = [];
  for (const m of src.matchAll(
    /(?:const|let)\s+(\w+)\s*=\s*(?:await\s+)?(?:useTranslations|getTranslations)\(\s*(?:\{[^}]*namespace:\s*)?(?:(["'`])([^"'`]+)\2)?/g,
  )) {
    // Строка не поймалась: либо скобки пусты (корень словаря), либо область
    // названа переменной — и тогда разобрать её нечем.
    const rest = src.slice((m.index ?? 0) + m[0].length);
    const ns = m[3] ?? (rest.trimStart().startsWith(")") ? "" : null);
    assigns.push({ at: m.index ?? 0, name: m[1], ns });
  }
  if (assigns.length === 0) return [];
  const out: Hit[] = [];
  for (const m of src.matchAll(/\b(\w+)(?:\.rich)?\(\s*["'`]([a-zA-Z][\w.]*)["'`]/g)) {
    const prior = assigns.filter((a) => a.name === m[1] && a.at < (m.index ?? 0)).pop();
    // Область названа переменной — разобрать нечем, пропускаем.
    if (!prior || prior.ns === null) continue;
    const full = prior.ns ? `${prior.ns}.${m[2]}` : m[2];
    if (!hasKey(full)) out.push({ file, line: src.slice(0, m.index).split("\n").length, key: full });
  }
  for (const m of src.matchAll(/rawMessage\(\s*[^,]+,\s*["'`]([^"'`]+)["'`]/g)) {
    if (!hasKey(m[1])) out.push({ file, line: src.slice(0, m.index).split("\n").length, key: m[1] });
  }
  return out;
}

describe("ключи переводов", () => {
  it("каждый вызов перевода находит строку в английском словаре", () => {
    const bad = walk("src").flatMap(scan).map((h) => `${h.file}:${h.line} → ${h.key}`);
    expect([...new Set(bad)]).toEqual([]);
  });

  it("сторож видит выдуманный ключ", () => {
    expect(hasKey("common.cabinet")).toBe(true);
    expect(hasKey("common.cabinet.nope")).toBe(false);
    expect(hasKey("nope.nope")).toBe(false);
  });
});
