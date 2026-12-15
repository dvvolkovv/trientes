import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Граница слайса GL: ключ службы картинок **никогда** не уходит в адрес запроса и
 * никогда не печатается в журнал.
 *
 * Решение владельца дословно: «ключ передавать в заголовке `x-goog-api-key`, а не в URL,
 * как в `scripts/*`. В журналы — никогда URL и заголовки запросов». Скрипты переводов
 * и запасного синтеза речи так и зовут Gemini (ключ в адресе), и копия того приёма в
 * коде сайта означала бы ключ в журналах прокси и в чужих трассировках.
 */
const FILE = "src/lib/products/image-ai.ts";

describe("ключ службы картинок", () => {
  const src = readFileSync(FILE, "utf8");

  it("уходит только заголовком", () => {
    expect(src).toContain('"x-goog-api-key"');
    expect(src).not.toMatch(/\?key=/);
    expect(src).not.toMatch(/key=\$\{/);
  });

  it("берётся из своей переменной, а не из ключа скриптов", () => {
    expect(src).toContain("GEMINI_IMAGE_API_KEY");
    expect(src).not.toMatch(/process\.env\.GEMINI_API_KEY/);
  });

  it("ни один журнал не печатает адрес, заголовки или тело", () => {
    const logs = src.match(/console\.(error|log|warn)\([^)]*\)/g) ?? [];
    expect(logs.length).toBeGreaterThan(0);
    for (const line of logs) {
      expect(line).not.toMatch(/API|url|headers|body|key/i);
    }
  });
});
