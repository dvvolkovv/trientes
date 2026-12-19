import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import ru from "../../messages/ru.json";

/**
 * Переход **внутри сайта** не должен оставлять путей ключей на экране.
 *
 * Словарь уезжает в браузер срезом по маршруту (слайс GP), а провайдер стоял в
 * раскладке локали — при клиентской навигации она не перерисовывается, и набор
 * областей застывал на той странице, с которой человек вошёл. Живой замер
 * 19.12.2026: переход «Кабинет → Редактировать профиль» давал 48 путей ключей
 * вместо подписей, главная → каталог — `scanner.open` на кнопке сканера.
 *
 * Поэтому мерим именно переход, а не `page.goto`: прямая загрузка была чистой
 * всё это время, и ни один из 429 тестов дефекта не видел. Клиентскость
 * перехода доказывается меткой на `window`: полная загрузка её стирает, и тогда
 * тест честно падает, а не проходит, ничего не проверив.
 */

function dbUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const env = readFileSync(join(process.cwd(), ".env"), "utf-8");
  const line = env.split("\n").find((l) => l.startsWith("DATABASE_URL="));
  if (!line) throw new Error("DATABASE_URL not found");
  return line.slice("DATABASE_URL=".length).trim().replace(/^"|"$/g, "");
}

const prisma = new PrismaClient({ datasources: { db: { url: dbUrl() } } });

/** Корни словаря: по ним и опознаётся путь ключа, вышедший на экран. */
const ROOTS = Object.keys(ru as Record<string, unknown>);

let userId = "";
let sessionToken = "";

test.beforeAll(async () => {
  const suffix = randomBytes(4).toString("hex");
  const user = await prisma.user.create({
    data: {
      username: `e2enav_${suffix}`,
      name: "E2E nav",
      firstName: "E2E",
      lastName: "Nav",
      email: `e2enav_${suffix}@example.org`,
      role: "USER",
      preferredLocale: "ru",
    },
    select: { id: true },
  });
  userId = user.id;
  sessionToken = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken, userId, expires: new Date(Date.now() + 864e5) },
  });
});

test.afterAll(async () => {
  if (userId) await prisma.user.delete({ where: { id: userId } }).catch(() => {});
  await prisma.$disconnect();
});

/** Пути ключей, видные человеку на экране. */
async function keysOnScreen(page: Page): Promise<string[]> {
  return page.evaluate((roots: string[]) => {
    const text = document.body.innerText;
    const found = new Set<string>();
    for (const root of roots) {
      const re = new RegExp(`\\b${root}\\.[A-Za-z0-9_]+(\\.[A-Za-z0-9_]+)*`, "g");
      for (const m of text.match(re) ?? []) found.add(m);
    }
    return [...found];
  }, ROOTS);
}

/** Переход ссылкой, с доказательством того, что страница не перезагружалась. */
async function clickThrough(page: Page, href: string) {
  await page.evaluate(() => {
    (window as unknown as { __navMark?: boolean }).__navMark = true;
  });
  // Видимую, а не первую в разметке: та же ссылка лежит в закрытом бургер-меню,
  // и клик по скрытой ждал бы её появления до таймаута.
  await page.locator(`a[href="${href}"]:visible`).first().click();
  await page.waitForURL(`**${href}`);
  await page.waitForLoadState("networkidle");
  const stillClient = await page.evaluate(
    () => (window as unknown as { __navMark?: boolean }).__navMark === true,
  );
  expect(stillClient, "переход должен быть клиентским, иначе тест ничего не меряет").toBe(true);
}

test("переход с главной в каталог не оставляет путей ключей", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/ru", { waitUntil: "domcontentloaded" });
  await clickThrough(page, "/ru/products");
  expect(await keysOnScreen(page)).toEqual([]);
});

test("переход «Кабинет → Редактировать профиль» не оставляет путей ключей", async ({
  page,
  context,
  baseURL,
}) => {
  const host = new URL(baseURL ?? "http://127.0.0.1:3200").hostname;
  await context.addCookies([
    {
      name: "__Secure-authjs.session-token",
      value: sessionToken,
      domain: host,
      path: "/",
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
    },
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/ru/cabinet", { waitUntil: "domcontentloaded" });
  // Доказательство входа: без него мерили бы страницу входа.
  await expect(page.locator("text=E2E Nav").first()).toBeVisible();
  await clickThrough(page, "/ru/cabinet/profile");
  expect(await keysOnScreen(page)).toEqual([]);
});
