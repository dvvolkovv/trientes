import { test, expect } from "@playwright/test";

// Transparent 1×1 RGBA PNG.
const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNgAAIAAAUAAen63NgAAAAASUVORK5CYII=",
  "base64",
);

test("home page renders top-coin table with at least 10 rows", async ({ page, baseURL }) => {
  // /uploads/ is filled at runtime (coin-card logos and other user uploads) and
  // is gitignored, so a clean checkout 404s on it. Serve a real image for our
  // own origin only; third-party URLs that merely contain /uploads/ (news
  // thumbnails) load as usual.
  const origin = new URL(baseURL!).origin;
  await page.route("**/uploads/**", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || !url.pathname.startsWith("/uploads/")) return route.fallback();
    return route.fulfill({ status: 200, contentType: "image/png", body: PIXEL_PNG });
  });

  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  const response = await page.goto("/en", { waitUntil: "domcontentloaded" });
  expect(response?.status()).toBe(200);

  // Table proper — top-coins list. Match by role, not by class.
  const table = page.getByRole("table").first();
  await expect(table).toBeVisible();

  const rowCount = await table.locator("tbody tr").count();
  expect(rowCount).toBeGreaterThanOrEqual(10);

  // SSE/live-tick errors are noisy in the browser but should not throw.
  // Filter benign third-party errors and assert no real ones remain.
  const realErrors = consoleErrors.filter(
    (e) => !/favicon|EventSource|ChunkLoadError/i.test(e)
  );
  expect(realErrors, realErrors.join("\n")).toEqual([]);
});

test("coin icons come from our own origin, not a third-party CDN", async ({ page }) => {
  await page.goto("/en", { waitUntil: "domcontentloaded" });

  const table = page.getByRole("table").first();
  await expect(table).toBeVisible();

  const srcs = await table
    .locator("tbody tr img")
    .evaluateAll((imgs) => imgs.map((i) => i.getAttribute("src") ?? ""));
  expect(srcs.length).toBeGreaterThanOrEqual(10);

  // A logo served straight from coin-images.coingecko.com is only as reachable
  // as that CDN is from the visitor's network; ours is as reachable as the page
  // they are already looking at.
  const external = srcs.filter((s) => /^https?:\/\//.test(s));
  expect(external, external.join("\n")).toEqual([]);
});

/**
 * Узкий экран главной (починка веса, 17.12.2026).
 *
 * Список монет рисуется одной разметкой на обе ширины, то есть на телефоне
 * таблица раскладывается сеткой в карточку — а это ровно тот случай, когда
 * ширина уезжает молча. Заодно граница держит и героя страницы: обходом
 * элементов нашлось, что `grid-cols-12 gap-8` на 320 px требует 352 px только
 * на промежутки, и зверь с числами обрезались справа на 48 px.
 *
 * 280 px — не придуманная ширина: текстовое увеличение Safari («Aa» 150 % на
 * iPhone 15) даёт эффективные 262–280 px (разбор BX).
 */
for (const width of [280, 320, 390]) {
  test(`главная не едет вбок на ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["/ru", "/en"]) {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      const sizes = await page.evaluate(() => {
        const doc = document.documentElement;
        let worst: { tag: string; cls: string; right: number; text: string } | null = null;
        for (const el of Array.from(document.querySelectorAll("body *"))) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 && r.height === 0) continue;
          // Бегущую строку отсекаем по её же признаку: она шире окна во много
          // раз, но обрезана `overflow-x: clip` и в прокрутку не входит —
          // названная виновником, она увела бы починку не туда.
          if (r.right > doc.scrollWidth + 1) continue;
          if (r.right > doc.clientWidth + 1 && (!worst || r.right > worst.right)) {
            worst = {
              tag: el.tagName.toLowerCase(),
              cls: String((el as HTMLElement).className ?? "").slice(0, 120),
              right: Math.round(r.right),
              text: (el.textContent ?? "").slice(0, 60),
            };
          }
        }
        return { scroll: doc.scrollWidth, client: doc.clientWidth, worst };
      });
      expect(
        sizes.scroll,
        `${path} на ${width} px — ${JSON.stringify(sizes.worst)}`,
      ).toBeLessThanOrEqual(sizes.client);
    }
  });
}

test("на телефоне строка списка показывает цену, график и закладку", async ({ page }) => {
  // Прежде на узком экране рисовалась вторая разметка (карточки `md:hidden`),
  // и строки таблицы прятались целиком. Теперь строка одна: проверяем, что на
  // телефоне у неё видно то же, что видела карточка.
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/ru", { waitUntil: "domcontentloaded" });

  const first = page.locator("tbody tr").first();
  await expect(first).toBeVisible();
  await expect(first.locator("[data-live-price]")).toBeVisible();
  await expect(first.locator("svg").last()).toBeVisible();
  await expect(first.locator("button").first()).toBeVisible();

  // Столбцы, которых в карточке не было, на телефоне скрыты — но строка одна,
  // а не две: второго списка в разметке нет.
  const lists = await page.locator("tbody").count();
  expect(lists).toBe(1);
});
