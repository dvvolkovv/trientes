/**
 * Живой прогон слайса GX настоящим браузером: полоса групп, разделы группы,
 * «Входящие» с тремя отборами и сужение по выданным очередям.
 * Данные готовит `gx-live-seed.ts`, убирает `gx-live-clean.ts`.
 */
import { chromium, type BrowserContext } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3200";
const seed = JSON.parse(process.argv[2] ?? "{}");
const host = new URL(BASE).hostname;

async function ctxFor(browser: Awaited<ReturnType<typeof chromium.launch>>, token: string, width = 390) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 } });
  await ctx.addCookies([
    {
      name: "__Secure-authjs.session-token",
      value: token,
      domain: host,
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
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  const res = await page.goto(`${BASE}${url}`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(500);
  return { page, status: res?.status() ?? 0, errors };
}

/** Подписи кнопок полосы: верхняя — группы, нижняя — разделы. */
async function strips(page: Awaited<ReturnType<typeof open>>["page"]) {
  // Внутри `page.evaluate` вложенных стрелок не пишем: esbuild под `tsx`
  // вставляет в них `__name`, которого в браузере нет (ловушка прогона).
  return page.evaluate(`(() => {
    // Полоса админки — не первый nav на странице: первый принадлежит шапке сайта
    // (ловушка прогона: он дал четырнадцать пустых рядов).
    const navs = Array.from(document.querySelectorAll("nav"));
    const nav = navs.filter((n) => n.querySelector('a[href*="/admin/"]')).pop();
    if (!nav) return { groups: [], sections: [] };
    const rows = Array.from(nav.children);
    const out = [];
    for (const row of rows) {
      const names = [];
      for (const a of row.querySelectorAll("a")) names.push((a.textContent || "").trim());
      out.push(names);
    }
    return { groups: out[0] || [], sections: out[1] || [] };
  })()`) as Promise<{ groups: string[]; sections: string[] }>;
}

async function hscroll(page: Awaited<ReturnType<typeof open>>["page"]) {
  return page.evaluate(`({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth })`) as Promise<{ scrollWidth: number; clientWidth: number }>;
}

async function main() {
  const browser = await chromium.launch();
  const narrow = await ctxFor(browser, seed.narrow.token);
  const owner = await ctxFor(browser, seed.owner.token);

  // 1. Главный экран: /admin ведёт во «Входящие».
  {
    const page = await narrow.newPage();
    const res = await page.goto(`${BASE}/ru/admin`, { waitUntil: "domcontentloaded" });
    console.log("1 /ru/admin →", page.url().replace(BASE, ""), "| статус", res?.status());
    await page.close();
  }

  // 2. Узкий сотрудник: группы без «Каталога» и «Управления».
  {
    const { page, status, errors } = await open(narrow, "/ru/admin/inbox");
    const s = await strips(page);
    const text = await page.locator("body").innerText();
    console.log("2 узкий, статус", status, "| группы:", s.groups.join(" · "));
    console.log("   разделы группы:", s.sections.join(" · "));
    console.log("   заголовок:", text.split("\n").slice(0, 4).join(" | "));
    console.log(
      "   строки дел:",
      text.split("\n").filter((l) => l.includes("gxlive")).join(" | "),
    );
    console.log("   чужая очередь KYB в списке:", text.includes("KYB чужой") ? "ЕСТЬ — дефект" : "нет");
    console.log("   ошибки консоли:", errors.length);
    await page.close();
  }

  // 3. Отборы: мои, просроченные, по очереди.
  for (const [name, url] of [
    ["мои", "/ru/admin/inbox?mine=1"],
    ["просроченные", "/ru/admin/inbox?late=1"],
    ["очередь points", "/ru/admin/inbox?queue=points"],
    ["чужая очередь в адресе", "/ru/admin/inbox?queue=kyb"],
    ["мои+просроченные", "/ru/admin/inbox?mine=1&late=1"],
  ] as const) {
    const { page, status } = await open(narrow, url);
    const text = await page.locator("body").innerText();
    const rows = text.split("\n").filter((l) => l.includes("gxlive"));
    console.log(`3 ${name}: статус ${status} | дел ${rows.length}:`, rows.join(" | ") || "—");
    await page.close();
  }

  // 4. Владелец: все четыре живые группы, «Деньги и споры» нет.
  {
    const { page } = await open(owner, "/ru/admin/inbox");
    const s = await strips(page);
    const text = await page.locator("body").innerText();
    console.log("4 владелец | группы:", s.groups.join(" · "));
    console.log("   «Деньги и споры»:", s.groups.some((g) => /Деньги/.test(g)) ? "ЕСТЬ — дефект" : "нет");
    console.log("   видит KYB:", text.includes("KYB чужой") ? "да" : "НЕТ");
    await page.close();
  }

  // 5. Разделы групп у владельца.
  for (const [name, url] of [
    ["Участники", "/ru/admin/business"],
    ["Каталог", "/ru/admin/coins"],
    ["Управление", "/ru/admin/staff"],
    ["Очереди", "/ru/admin/queues"],
    ["Уведомления", "/ru/admin/notifications"],
  ] as const) {
    const { page, status } = await open(owner, url);
    const s = await strips(page);
    const active = await page.evaluate(`(() => {
      const navs = Array.from(document.querySelectorAll("nav"));
      const nav = navs.filter((n) => n.querySelector('a[href*="/admin/"]')).pop();
      const rows = Array.from(nav ? nav.children : []);
      const out = [];
      for (const r of rows) {
        const names = [];
        for (const a of r.querySelectorAll('a[aria-current="page"]')) names.push((a.textContent || "").trim());
        out.push(names);
      }
      return out;
    })()`);
    console.log(`5 ${name}: статус ${status} | активно:`, JSON.stringify(active), "| разделы:", s.sections.join(" · "));
    await page.close();
  }

  // 6. Ширины: прокрутки вбок нет.
  for (const width of [280, 320, 390]) {
    const ctx = await ctxFor(browser, seed.owner.token, width);
    for (const url of ["/ru/admin/inbox", "/ru/admin/queues"]) {
      const page = await ctx.newPage();
      await page.goto(`${BASE}${url}`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(300);
      const m = await hscroll(page);
      console.log(`6 ${width}px ${url}: ${m.scrollWidth} / ${m.clientWidth}`, m.scrollWidth > m.clientWidth ? "— ЕДЕТ ВБОК" : "ок");
      await page.close();
    }
    await ctx.close();
  }

  await browser.close();
}

main();
