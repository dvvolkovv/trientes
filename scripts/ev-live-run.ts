/**
 * Живой прогон слайса EV настоящим браузером: товаровед видит причины расчёта, числа и
 * поправку, применяет её; владелец ставит лимит и назначает ответственного; отправка
 * уходит на утверждение; владелец отказывает с причиной и затем утверждает.
 * Данные готовит `ev-live-seed.ts`, убирает `ev-live-clean.ts`.
 */
import { chromium, type BrowserContext } from "@playwright/test";

const BASE = "https://trientes.org";
const seed = JSON.parse(process.argv[2] ?? "{}");

async function ctxFor(browser: Awaited<ReturnType<typeof chromium.launch>>, token: string, width = 390) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, ignoreHTTPSErrors: true });
  await ctx.addCookies([
    {
      name: "__Secure-authjs.session-token",
      value: token,
      domain: "trientes.org",
      path: "/",
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
    },
  ]);
  return ctx;
}

async function open(ctx: BrowserContext, url: string) {
  const page = await ctx.newPage();
  const res = await page.goto(`${BASE}${url}`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(600);
  return { page, status: res?.status() ?? 0 };
}

const lines = (text: string, re: RegExp) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && re.test(l))
    .join(" | ");

async function main() {
  const browser = await chromium.launch();
  const buyer = await ctxFor(browser, seed.buyer.token);
  const owner = await ctxFor(browser, seed.owner.token);
  const keeper = await ctxFor(browser, seed.keeper.token);
  const supply = `/ru/cabinet/companies/${seed.companyId}/supply`;

  // 1. Товаровед: черновик автозаказа, причины расчёта, числа и поправка.
  let orderUrl = "";
  {
    const { page } = await open(buyer, supply);
    const text = await page.locator("body").innerText();
    console.log("1 список:", lines(text, /Черновик|автозаказ|Строк|ответственный|утвержд/i));
    const href = await page.locator(`a[href*="/supply/"]`).first().getAttribute("href");
    orderUrl = href ?? "";
    await page.close();
  }
  {
    const { page } = await open(buyer, orderUrl);
    const text = await page.locator("body").innerText();
    console.log("2 заказ, чай:", lines(text, /чай|остаток|продано|хватит|Поправка|точк/i));
    console.log("2 заказ, кофе:", lines(text, /кофе|темпе/i));
    // Применяем поправку у первой строки.
    const apply = page.getByRole("button", { name: /Применить поправку/ }).first();
    console.log("3 кнопка поправки:", (await apply.count()) > 0 ? "есть" : "НЕТ");
    await apply.click();
    await page.waitForTimeout(1500);
    const after = await page.locator("body").innerText();
    console.log("3 после применения:", lines(after, /чай|поправка прим/i));
    await page.close();
  }

  // 4. Владелец: лимит утверждения и ответственный товаровед.
  {
    const { page } = await open(owner, supply);
    const text = await page.locator("body").innerText();
    console.log("4 лимит виден владельцу:", /лимит утверждения/i.test(text) ? "да" : "НЕТ");
    await page.getByLabel("Лимит", { exact: true }).fill("100");
    await page.locator('select').last().selectOption("EUR").catch(() => {});
    await page.getByRole("button", { name: "Сохранить" }).last().click();
    await page.waitForTimeout(1500);
    const after = await page.locator("body").innerText();
    console.log("4 после сохранения лимита:", lines(after, /Лимит|100/i));
    await page.close();
  }
  {
    const { page } = await open(owner, supply);
    await page.getByRole("button", { name: "Назначить товароведа" }).click();
    await page.waitForTimeout(300);
    await page.getByRole("button", { name: "Категория", exact: true }).click();
    await page.waitForTimeout(300);
    // Ось «категория» → «Продукты питания»; человек — товаровед.
    const selects = page.locator("select");
    const n = await selects.count();
    for (let i = 0; i < n; i += 1) {
      const opts = await selects.nth(i).locator("option").allInnerTexts();
      if (opts.some((o) => /Продукты/.test(o))) await selects.nth(i).selectOption({ label: opts.find((o) => /Продукты/.test(o))! });
      if (opts.some((o) => o.includes("evlive_buyer"))) await selects.nth(i).selectOption({ label: "@evlive_buyer" });
    }
    await page.getByRole("button", { name: "Сохранить" }).first().click();
    await page.waitForTimeout(1500);
    const after = await page.locator("body").innerText();
    console.log("5 ответственный:", lines(after, /evlive_buyer|Категория|Продукты/i));
    await page.close();
  }

  // 6. Владелец пробует назначить кладовщика — у него нет доступа к разделу.
  {
    const { page } = await open(owner, supply);
    await page.getByRole("button", { name: "Назначить товароведа" }).click();
    await page.waitForTimeout(300);
    const selects = page.locator("select");
    const n = await selects.count();
    const all: string[] = [];
    for (let i = 0; i < n; i += 1) {
      const opts = await selects.nth(i).locator("option").allInnerTexts();
      if (opts.some((o) => o.includes("evlive"))) all.push(...opts);
    }
    console.log("6 в списке ответственных:", all.join(", "));
    await page.close();
  }

  // 7. Товаровед отправляет: сумма неизвестна (цен нет) — уходит на утверждение.
  {
    const { page } = await open(buyer, orderUrl);
    await page.getByRole("button", { name: /^Отправить/ }).first().click();
    await page.waitForTimeout(1800);
    const text = await page.locator("body").innerText();
    console.log("7 после отправки:", lines(text, /утвержд|лимит|Отправить/i));
    await page.close();
  }

  // 8. Владелец: отказ без причины, затем с причиной.
  {
    const { page } = await open(owner, orderUrl);
    const text = await page.locator("body").innerText();
    console.log("8 владелец видит:", lines(text, /утвержд|Просьба/i));
    await page.getByRole("button", { name: "Не утверждать" }).click();
    await page.waitForTimeout(300);
    await page.getByRole("button", { name: "Подтвердить с этой причиной" }).click();
    await page.waitForTimeout(1500);
    console.log("8 отказ без причины:", lines(await page.locator("body").innerText(), /причин|Укажите/i));
    await page.getByLabel("Причина").fill("Сначала согласуйте цены с поставщиком");
    await page.getByRole("button", { name: "Подтвердить с этой причиной" }).click();
    await page.waitForTimeout(1800);
    console.log("8 после отказа:", lines(await page.locator("body").innerText(), /не утвердил|утвержд/i));
    await page.close();
  }

  // 9. Товаровед читает причину отказа и отправляет снова.
  {
    const { page } = await open(buyer, orderUrl);
    console.log("9 товаровед видит отказ:", lines(await page.locator("body").innerText(), /не утвердил/i));
    await page.getByRole("button", { name: /^Отправить/ }).first().click();
    await page.waitForTimeout(1800);
    console.log("9 снова на утверждении:", lines(await page.locator("body").innerText(), /утвержд/i));
    await page.close();
  }

  // 10. Владелец утверждает — заказ уходит поставщику.
  {
    const { page } = await open(owner, orderUrl);
    await page.getByRole("button", { name: "Утвердить и отправить" }).click();
    await page.waitForTimeout(2000);
    const text = await page.locator("body").innerText();
    console.log("10 после утверждения:", lines(text, /Отправлен|Кто утвердил|evlive_owner|ответственн/i));
    await page.close();
  }

  // 11. Кладовщик без права на поставки.
  {
    const { page, status } = await open(keeper, supply);
    console.log("11 кладовщик:", status);
    await page.close();
  }

  // 12. Прокрутка вбок на узких экранах.
  for (const width of [280, 320, 390]) {
    const ctx = await ctxFor(browser, seed.owner.token, width);
    const { page } = await open(ctx, supply);
    const m = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    console.log(`12 ширина ${width}: scroll ${m.scroll} / client ${m.client}`);
    await page.close();
    await ctx.close();
  }

  await browser.close();
}

main();
