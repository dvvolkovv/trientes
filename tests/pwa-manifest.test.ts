import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "@/app/manifest";

const ROOT = path.resolve(__dirname, "..");

/**
 * Установка сайта приложением (слайс GW).
 *
 * Манифест — договор с операционной системой телефона, и ошибка в нём не падает
 * нигде: приложение просто не предлагается к установке, а узнать об этом можно
 * только с настоящего телефона. Поэтому обязательные поля держит тест.
 */
describe("манифест приложения", () => {
  const m = manifest();

  it("несёт обязательные поля", () => {
    expect(m.name).toBeTruthy();
    expect(m.short_name).toBeTruthy();
    expect(m.display).toBe("standalone");
    expect(m.theme_color).toBeTruthy();
    expect(m.background_color).toBeTruthy();
  });

  /**
   * `start_url` без отрезка локали: язык выбирает мидлвар, как при обычном заходе.
   * Прибей его к `/en`, и человек, поставивший приложение с русской страницы,
   * открывал бы его по-английски.
   */
  it("открывается с корня, а не с одного языка", () => {
    expect(m.start_url).toBe("/");
    expect(m.scope).toBe("/");
  });

  it("значки есть 192 и 512, и среди них maskable", () => {
    const icons = m.icons ?? [];
    const sizes = icons.map((icon) => icon.sizes);
    expect(sizes).toContain("192x192");
    expect(sizes).toContain("512x512");
    expect(icons.some((icon) => icon.purpose === "maskable")).toBe(true);
    for (const icon of icons) {
      const file = path.join(ROOT, "public", String(icon.src).replace(/^\//, ""));
      expect(existsSync(file), `нет файла значка ${icon.src}`).toBe(true);
    }
  });

  /** Манифест ссылается из раскладки; без ссылки браузер его не ищет. */
  it("раскладка локали объявляет манифест и режим приложения у iOS", () => {
    const layout = readFileSync(path.join(ROOT, "src/app/[locale]/layout.tsx"), "utf8");
    expect(layout).toContain('manifest: "/manifest.webmanifest"');
    expect(layout).toContain("appleWebApp");
  });

  /**
   * Мидлвар не должен уводить манифест на `/en/manifest.webmanifest`: такого
   * маршрута нет, и браузер получил бы 404 вместо описания приложения.
   */
  it("мидлвар пропускает манифест мимо отрезка локали", () => {
    const middleware = readFileSync(path.join(ROOT, "src/middleware.ts"), "utf8");
    expect(middleware).toContain("manifest");
  });
});
