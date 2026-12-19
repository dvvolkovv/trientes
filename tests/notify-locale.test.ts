import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Весть человеку — на языке его кабинета, а не на нашем.
 *
 * Правило живёт в проекте с слайса AO («заготовки — на языке кабинета
 * заявителя: текст прочитает он») и подтверждено письмом сброса пароля, вопросом
 * владельцу точки в AQ и числами в записи получателя в GI. Но держалось оно
 * только памятью, и живой обход 19 декабря нашёл в ленте русского кабинета
 * английскую строку: «✅ Your point "ALTA" was approved and is now visible on the
 * navigator» — всего таких мест оказалось двадцать три.
 *
 * Поэтому дверь к вести человеку одна — `notifyInUserLocale`, и она читает
 * строку из переводов. Английский литерал в теле `notifyUser` допустим ровно
 * там, где получатель — **сотрудник платформы**: его служебные тексты по решению
 * AS остаются английскими. Такие файлы названы поимённо с причиной: список
 * короткий нарочно, он и есть ответ на вопрос «кому мы пишем по-английски».
 */

/** Кому мы пишем по-английски — и почему. */
const ENGLISH_ON_PURPOSE: Record<string, string> = {
  "src/app/actions/staff-access.ts": "сотруднику платформы: служебные тексты смены по-английски (решение AS)",
  "src/lib/cases/admin-notify.ts": "колокольчик сотрудника платформы (слайс AS)",
};

const ENGLISH_STOP_WORDS = new Set([
  "the", "and", "from", "with", "your", "this", "that", "have", "been", "only",
  "what", "which", "their", "they", "who", "each", "into", "about", "after",
  "before", "between", "during", "there", "these", "those", "than", "does",
  "done", "our", "you", "are", "for", "was", "were", "will", "can", "now",
  "please", "has", "its", "it",
]);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

/** Комментарии снимаем: пояснение к правилу называет его же словами (урок GA). */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .split("\n")
    .map((l) => l.replace(/\/\/.*$/, ""))
    .join("\n");
}

function englishHits(text: string): string[] {
  const words = text.replace(/\$\{[^}]*\}/g, " ").toLowerCase().match(/[a-z]{2,}/g) ?? [];
  return [...new Set(words.filter((w) => ENGLISH_STOP_WORDS.has(w)))];
}

describe("весть человеку — на его языке", () => {
  const files = walk("src").filter((f) => readFileSync(f, "utf8").includes("notifyUser("));

  it("ни одного английского текста вести мимо переводов", () => {
    const bad: string[] = [];
    for (const file of files) {
      const rel = file.replace(/\\/g, "/");
      if (rel in ENGLISH_ON_PURPOSE) continue;
      const src = stripComments(readFileSync(file, "utf8"));
      src.split("\n").forEach((line, i) => {
        const m = line.match(/^\s*(text|subject|title|body):\s*[`"'](.+)$/);
        if (!m) return;
        const hits = englishHits(m[2]);
        if (hits.length >= 2) bad.push(`${rel}:${i + 1} ${m[1]}: ${m[2].slice(0, 70)} → ${hits.join(",")}`);
      });
    }
    expect(bad).toEqual([]);
  });

  it("список исключений не протух: каждый названный файл всё ещё шлёт вести", () => {
    const missing = Object.keys(ENGLISH_ON_PURPOSE).filter((f) => !files.includes(f));
    expect(missing).toEqual([]);
  });
});
