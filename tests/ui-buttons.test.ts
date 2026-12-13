import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * Граница единого вида кнопок (просьба владельца 13.12.2026: «чтобы не было
 * в одном месте одних кнопок, а в другом других»).
 *
 * Правила вида живут в `src/lib/admin-ui.ts` и только там. Своя кнопка,
 * собранная из тех же классов руками, отличается от общей мелочью — цветом
 * подложки или скруглением, — и именно из таких мелочей складывается разнобой:
 * до этой границы в проекте было шесть таких мест.
 *
 * Тест читает исходники, потому что дефект виден только в соседстве: сами по
 * себе `h-12` и `rounded-[14px]` законны (плитки, поля ввода, рамки), а
 * запрещено их сочетание, повторяющее готовую кнопку.
 */

const SRC = resolve(__dirname, "..", "src");
/**
 * Правил вида два, и оба названы здесь: админка с кабинетом (`admin-ui`) и
 * публичная карточка предприятия (`company-card-ui` — там свой размер, потому
 * что ячейки у́же). Третьего набора быть не должно.
 */
const ALLOWED = new Set([
  resolve(SRC, "lib/admin-ui.ts"),
  resolve(SRC, "lib/company-card-ui.ts"),
]);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(full)) out.push(full);
  }
  return out;
}

/** Строка, которая собирает кнопку: высота пальца + скругление + заливка или рамка. */
function looksLikeButton(line: string): boolean {
  if (!/\bh-1[12]\b/.test(line)) return false;
  if (!/rounded-\[(14|16)px\]|rounded-full/.test(line)) return false;
  if (!/\bbg-accent\b|\bborder-hairline\b|\bborder-down\b/.test(line)) return false;
  // У кнопки есть горизонтальный паддинг; кружок аватара и значок — нет.
  if (!/\bpx-[\d.]+\b/.test(line)) return false;
  // Кнопка — то, что ведёт себя как кнопка: центрирует содержимое и жирнит подпись.
  return /items-center/.test(line) && /font-(semibold|bold)/.test(line);
}

describe("единый вид кнопок", () => {
  it("своих кнопок мимо admin-ui.ts в src нет", () => {
    const found: string[] = [];
    for (const file of walk(SRC)) {
      if (ALLOWED.has(file)) continue;
      readFileSync(file, "utf8").split("\n").forEach((line, i) => {
        if (looksLikeButton(line)) found.push(`${file.slice(SRC.length + 1)}:${i + 1}`);
      });
    }
    expect(found, `своя кнопка вместо ADMIN_BUTTON*:\n${found.join("\n")}`).toEqual([]);
  });

  // Сторож самого сторожа: правило, которое ничего не ловит, — не правило.
  it("правило узнаёт настоящую кнопку и не трогает плитку", () => {
    expect(
      looksLikeButton(
        'className="flex h-12 w-full items-center justify-center rounded-[14px] bg-accent px-4 text-sm font-semibold"',
      ),
    ).toBe(true);
    expect(looksLikeButton('className="flex h-12 w-12 rounded-[14px] bg-card-alt"')).toBe(false);
    expect(
      looksLikeButton(
        'className="flex h-12 w-12 items-center justify-center rounded-full border border-hairline bg-card-alt text-[18px] font-bold"',
      ),
    ).toBe(false);
    expect(looksLikeButton('className="aspect-square rounded-[22px] border border-hairline"')).toBe(false);
  });
});
