/**
 * Снимки карточки TAL: подсказка о переносах между сетями у «Объёма 24 ч».
 *
 *   tsx scripts/tmp/fs-shot.ts <база> <куда>
 *
 * Мерит и горизонтальную прокрутку: подпись под числом в таблице рынков легко
 * растягивает страницу на узком экране, и ловить это надо измерением, а не глазом.
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const base = process.argv[2] ?? "http://127.0.0.1:3210";
const out = process.argv[3] ?? "/home/dv/trientes-artifacts/screens";

async function main() {
  mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  for (const [locale, width] of [
    ["ru", 390],
    ["en", 390],
    ["ru", 1280],
    ["en", 1280],
  ] as const) {
    const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 } });
    const url = `${base}/${locale}/coin/taler`;
    const res = await page.goto(url, { waitUntil: "networkidle", timeout: 60_000 });
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      hint: Array.from(document.querySelectorAll("p, span"))
        .map((n) => (n.textContent ?? "").trim())
        .filter((s) => /переносы между сетями|cross-network transfers/i.test(s) && s.length < 120),
      volume: Array.from(document.querySelectorAll("td, dd"))
        .map((n) => (n.textContent ?? "").trim())
        .filter((s) => /^\$/.test(s))
        .slice(0, 4),
    }));
    console.log(
      `${locale} ${width}px → ${res?.status()} · scroll ${metrics.scrollWidth}/${metrics.clientWidth}` +
        ` · подсказка: ${metrics.hint[0] ?? "—"} · числа: ${metrics.volume.join(" | ")}`,
    );
    // Таблица рынков — та часть, которую смотрит владелец; снимаем её, а не всю
    // страницу: на длинной карточке подпись у числа иначе не разглядеть.
    const section = page.locator("section", { has: page.locator("table") }).first();
    const target = (await section.count()) > 0 ? section : page;
    await target.screenshot({ path: `${out}/fs-tal-${locale}-${width}.png` });
    await page.close();
  }
  await browser.close();
}

main();
