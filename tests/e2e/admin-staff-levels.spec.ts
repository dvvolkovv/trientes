import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { randomBytes, createCipheriv } from "node:crypto";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

/**
 * Выдача прав с телефона: все четыре уровня доступа должны быть видны целиком.
 *
 * Эта граница родилась из живой жалобы 11.12.2026: «этой опции нету в списке».
 * Матрица прав была таблицей «очередь × уровень» внутри `overflow-x-auto`, и на
 * телефоне колонка «одобряет» уходила за правый край — замер дал таблицу 465 px
 * в окне 292 px при экране 390. Владелец выдал сотруднику средний уровень,
 * думая, что отметил полный, и тот не мог принять ни одного решения.
 *
 * Тест ширины документа такое не ловит по построению: прокрутка внутри рамки
 * страницу не растягивает (это прямо разрешено в `product-no-hscroll`). Поэтому
 * здесь меряется другое — каждая плитка уровня против окна.
 */

function dbUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const env = readFileSync(join(process.cwd(), ".env"), "utf-8");
  const line = env.split("\n").find((l) => l.startsWith("DATABASE_URL="));
  if (!line) throw new Error("DATABASE_URL not found");
  return line.slice("DATABASE_URL=".length).trim().replace(/^"|"$/g, "");
}

function mfaKey(): Buffer {
  const env = readFileSync(join(process.cwd(), ".env"), "utf-8");
  const line = env.split("\n").find((l) => l.startsWith("MFA_SECRET_KEY="));
  if (!line) throw new Error("MFA_SECRET_KEY not found");
  // 64 шестнадцатеричных знака — так его читает `src/lib/mfa/secret-store.ts`.
  return Buffer.from(line.slice("MFA_SECRET_KEY=".length).trim().replace(/^"|"$/g, ""), "hex");
}

/** Тот же конверт, что `src/lib/mfa/secret-store.ts`: `iv:tag:body` в base64url. */
function sealSecret(secret: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", mfaKey(), iv);
  const body = Buffer.concat([c.update(secret), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString("base64url")).join(":");
}

const prisma = new PrismaClient({ datasources: { db: { url: dbUrl() } } });

const WIDTHS = [280, 320, 390];
const TAG = `e2elvl${randomBytes(3).toString("hex")}`;

let ownerId = "";
let staffId = "";
let sessionToken = "";

test.beforeAll(async () => {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "E2E levels owner", role: "OWNER", preferredLocale: "ru" },
    select: { id: true },
  });
  ownerId = owner.id;
  // Сотруднику платформы второй фактор обязателен (слайс BA): без штампа любая
  // страница админки уводит на его заведение, и тест мерил бы не тот экран.
  await prisma.staffMfa.create({
    data: { userId: ownerId, kind: "TOTP", secretEnc: sealSecret(randomBytes(20)), confirmedAt: new Date() },
  });
  sessionToken = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken, userId: ownerId, expires: new Date(Date.now() + 864e5), mfaAt: new Date() },
  });

  const staff = await prisma.user.create({
    data: { username: `${TAG}_staff`, name: "E2E levels staff", role: "STAFF", preferredLocale: "ru" },
    select: { id: true },
  });
  staffId = staff.id;
  await prisma.staffMember.create({
    data: {
      userId: staffId,
      title: "E2E levels reviewer",
      invitedById: ownerId,
      accessReviewAt: new Date(Date.now() + 180 * 864e5),
    },
  });
  // Уровень нарочно средний: ровно то состояние, в котором владелец не находил
  // «одобряет» и не мог его поставить.
  await prisma.staffGrant.create({ data: { userId: staffId, queue: "points", level: "HANDLE" } });
});

test.afterAll(async () => {
  for (const id of [staffId, ownerId]) {
    if (!id) continue;
    await prisma.staffGrant.deleteMany({ where: { userId: id } });
    await prisma.staffMember.deleteMany({ where: { userId: id } });
    await prisma.staffMfa.deleteMany({ where: { userId: id } });
    await prisma.session.deleteMany({ where: { userId: id } });
    await prisma.user.delete({ where: { id } }).catch(() => {});
  }
  await prisma.$disconnect();
});

test("уровень «одобряет» виден и выбирается на узком экране", async ({ page, context, baseURL }) => {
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

  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 1200 });
    await page.goto("/ru/admin/staff", { waitUntil: "domcontentloaded" });

    // Доказательство входа: без него тест мерил бы страницу входа и проходил зря.
    const card = page.locator("div.rounded-\\[20px\\]", { hasText: "E2E levels staff" }).first();
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: /Изменить доступ/ }).first().click();

    // Мерим внутри карточки сотрудника: на странице есть вторая матрица — форма
    // приглашения, — и общий счёт по документу складывал бы две разные.
    const levels = await card.evaluate((root) => {
      const limit = document.documentElement.clientWidth;
      const sets = Array.from(root.querySelectorAll("fieldset"));
      const out: { queue: string; text: string; right: number; width: number; height: number }[] = [];
      for (const f of sets) {
        const queue = f.querySelector("legend")?.textContent?.trim() ?? "";
        for (const l of Array.from(f.querySelectorAll("label"))) {
          const r = l.getBoundingClientRect();
          out.push({
            queue,
            text: l.textContent?.trim() ?? "",
            right: Math.round(r.right),
            width: Math.round(r.width),
            height: Math.round(r.height),
          });
        }
      }
      return { limit, out };
    });

    expect(levels.out.length, `width ${width}: матрица прав не найдена`).toBeGreaterThan(0);

    const approve = levels.out.filter((l) => l.text === "одобряет");
    expect(approve.length, `width ${width}: уровня «одобряет» нет ни у одной очереди`).toBe(12);

    for (const tile of levels.out) {
      expect(
        tile.right,
        `width ${width}: «${tile.text}» у «${tile.queue}» уходит за край (${tile.right} > ${levels.limit})`,
      ).toBeLessThanOrEqual(levels.limit + 1);
      // Порог пальца: плитка уровня — то, во что надо попасть пальцем.
      expect(tile.height, `width ${width}: «${tile.text}» ниже порога пальца`).toBeGreaterThanOrEqual(44);
    }

    // Выбор проходит нажатием, а не только рисуется: отмечаем «одобряет» у первой
    // очереди и проверяем, что радио под плиткой встало.
    const first = card.locator("fieldset").first();
    await first.getByText("одобряет", { exact: true }).click();
    await expect(first.locator('input[type="radio"]').nth(3)).toBeChecked();
  }
});
