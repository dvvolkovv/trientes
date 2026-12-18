import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "src");

/**
 * Нижняя панель вкладок `fixed` (слайс GW), поэтому всё, что липнет к низу окна,
 * обязано знать её высоту — иначе человек увидит свою кнопку наполовину под панелью.
 *
 * Правило одно и в одном месте: переменная `--tabbar-h` в `globals.css`. Файл, который
 * липнет к `bottom-0`, либо сама панель, либо полноэкранный слой, который панель
 * накрывает собой (его `z` выше `z-40`) — и тогда он назван здесь с причиной.
 */
const ALLOWED = new Map<string, string>([
  ["src/components/bottom-tabs.tsx", "сама панель"],
]);

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (full.endsWith(".tsx")) out.push(full);
  }
  return out;
}

describe("липкие полосы и нижняя панель", () => {
  it("к низу окна липнет только панель; остальные считают её высоту", () => {
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      const rel = path.relative(ROOT, file);
      if (ALLOWED.has(rel)) continue;
      const text = readFileSync(file, "utf8");
      // `absolute bottom-0` — внутри своего контейнера, панели он не касается.
      const sticksToWindow = /\b(fixed|sticky)\b[^"'`]*\bbottom-0\b/.test(text);
      if (sticksToWindow) offenders.push(rel);
    }
    expect(offenders, `липнут к низу окна мимо --tabbar-h: ${offenders.join(", ")}`).toEqual(
      [],
    );
  });

  it("переменная высоты объявлена один раз и обнуляется на широком экране", () => {
    const css = readFileSync(path.join(SRC, "app/globals.css"), "utf8");
    expect(css).toContain("--tabbar-h: 0px");
    expect(css).toMatch(/max-width: 767px[\s\S]*--tabbar-h: calc\(56px \+ env\(safe-area-inset-bottom\)\)/);
  });

  it("раскладка отодвигает содержимое на высоту панели", () => {
    const layout = readFileSync(path.join(SRC, "app/[locale]/layout.tsx"), "utf8");
    expect(layout).toContain("var(--tabbar-h)");
    expect(layout).toContain("<BottomTabs");
  });

  it("липкие полосы страниц поднимаются над панелью", () => {
    for (const rel of [
      "src/components/product/buy-box.tsx",
      "src/components/company-card/screen-switch.tsx",
    ]) {
      const text = readFileSync(path.join(ROOT, rel), "utf8");
      expect(text, `${rel} не учитывает высоту панели`).toContain("bottom-[var(--tabbar-h)]");
    }
  });
});
