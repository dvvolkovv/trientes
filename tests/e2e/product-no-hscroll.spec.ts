/**
 * Узкий экран на публичных страницах паспорта (слайс DY).
 *
 * Кабинет накрыт `cabinet-no-hscroll`, а карточка покупателя — нет, и живой прогон DY
 * нашёл на 280 px прокрутку вбок у фильтров каталога: длинное имя опции растягивало сам
 * `select`. Дефект старше слайса, поэтому граница ставится здесь, а не в кабинетном
 * тесте: у карточки покупателя теперь свой переключатель видов, и мерить её надо.
 *
 * 280 px — не придуманная ширина: текстовое увеличение Safari («Aa» 150 % на iPhone 15)
 * даёт эффективные 262–280 px (разбор BX).
 */
import { expect, test } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "https://trientes.org";

const PAGES = [
  "/ru/products",
  "/ru/products?q=yoga",
  // Фильтры слайса EB: плитки видов, поля шаблона, язык, цена с валютой и кэшбэк разом —
  // именно на них живой прогон мерил ширину, и держать это должен тест, а не память.
  "/ru/products?kind=CLASS&format=onsite&attr.level=beginner&lang=ru&priceMax=15&cur=EUR&cashback=1",
  // Ступени слайса FW: страна, свёрнутый шаг с «изменить», открытый шаг с плитками и
  // раскрытое «Уточнить» — свёрнутый отбор мерить бессмысленно (находка CC).
  "/ru/products?country=AT",
  "/ru/products?country=AT&b=services&sec=r:sport",
  "/ru/products?scope=world&b=services&sec=r:sport&dir=yoga&format=onsite&lang=ru&priceMax=15&cur=EUR&cashback=1",
  "/en/products",
  // Портал разработчика (слайс EM): на нём блоки кода, а они растягивают страницу охотнее
  // любого текста — мерить его надо, а не надеяться на `break-all`.
  "/ru/developers",
  "/en/developers",
  // Приём приглашения проекта (слайсы CI и FC): токен в адресе длинный, а на
  // странице длинные абзацы про то, кому достаётся паспорт. Негодный токен
  // показывает отказ — ширину мерить можно без сеанса.
  "/ru/project-invite/zzz-not-a-real-token-aaaaaaaaaaaaaaaa",
  // Ящики карточки (слайс FY): мерить надо **раскрытый** ящик — свёрнутый это одна
  // строка, и прокрутку в нём не поймать (находка CC). Якорь открывает нужный, поэтому
  // ширина меряется на характеристиках с таблицей и на «где купить» с ценами.
  "/ru/product/hatha-yoga",
  "/ru/product/hatha-yoga#specs",
  "/ru/product/hatha-yoga#where-to-buy",
  "/ru/product/hatha-yoga#service",
];

for (const width of [280, 320, 390]) {
  test(`публичный каталог не едет вбок на ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const path of PAGES) {
      await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
      // Называем виновника: «страница шире окна» без него не починить (приём
      // кабинетного теста ширины).
      const sizes = await page.evaluate(() => {
        const doc = document.documentElement;
        let worst: { tag: string; cls: string; right: number; text: string } | null = null;
        for (const el of Array.from(document.querySelectorAll("body *"))) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 && r.height === 0) continue;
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
