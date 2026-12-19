import { test, expect } from "@playwright/test";

// `nav` на странице теперь два: шапка и нижняя панель вкладок (слайс GW) — отсюда
// `.first()`: без него строгий режим Playwright падает на двух совпадениях.
const headerNav = (page: import("@playwright/test").Page) => page.locator("nav").first();

test("locale routes serve content under /en and /de", async ({ page }) => {
  const en = await page.goto("/en", { waitUntil: "domcontentloaded" });
  expect(en?.status()).toBe(200);
  await expect(headerNav(page)).toContainText("Exchanges");

  const de = await page.goto("/de", { waitUntil: "domcontentloaded" });
  expect(de?.status()).toBe(200);
  // Verify German locale content is rendered ("Exchanges" → "Börsen")
  await expect(headerNav(page)).toContainText("Börsen");
});

// Языки первых рынков (слайс HF): польская и итальянская страницы обязаны открываться
// и быть на своём языке — подпись в коде выходит по-английски именно здесь (живой
// прогон нашёл так шесть таких подписей в шапке и подвале).
test("first-market locales serve their own words", async ({ page }) => {
  const pl = await page.goto("/pl", { waitUntil: "domcontentloaded" });
  expect(pl?.status()).toBe(200);
  expect(await page.getAttribute("html", "lang")).toBe("pl");
  await expect(headerNav(page)).toContainText("Giełdy");
  await expect(page.locator("footer")).toContainText("Monety");

  const it = await page.goto("/it", { waitUntil: "domcontentloaded" });
  expect(it?.status()).toBe(200);
  expect(await page.getAttribute("html", "lang")).toBe("it");
  await expect(page.locator("footer")).toContainText("Mercati");
});
