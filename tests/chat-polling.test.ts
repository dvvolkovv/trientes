import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { proViewRows } from "@/lib/specialists/view-rows";
import type { ProThreadMessage } from "@/lib/specialists/threads";

/**
 * Граница починки FZ-2 (13.12.2026).
 *
 * Опрос разговора по услугам звал `router.refresh()`, а тот сбрасывает кэш роутера:
 * Next заново префетчит каждую ссылку шапки и подвала, и живой замер дал **14
 * запросов к страницам на один тик, ~56 в минуту в покое** — человек упирался в
 * меру nginx и видел 429. Чат команды (BP) и переписка с магазином (BQ) так не
 * делали никогда: у них своя выборка новых реплик.
 *
 * Тест читает исходники, потому что дефект виден только в их соседстве: сам по себе
 * `router.refresh()` законен (им отвечают на нажатие), и запрещён он ровно внутри
 * интервального опроса.
 */

/** Комментарии снимаем: пояснение к починке само называет `router.refresh()`. */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (full.endsWith(".tsx") || full.endsWith(".ts")) out.push(full);
  }
  return out;
}

describe("интервальный опрос не обновляет страницу целиком", () => {
  it("ни один setInterval не зовёт router.refresh в своём тике", () => {
    const offenders: string[] = [];
    for (const file of walk("src")) {
      const text = stripComments(readFileSync(file, "utf8"));
      if (!text.includes("setInterval")) continue;
      // Тело эффекта с опросом: от объявления тика до постановки интервала.
      const blocks = text.split("setInterval");
      for (let i = 0; i < blocks.length - 1; i += 1) {
        const before = blocks[i].slice(-600);
        if (/const tick\s*=/.test(before) && /router\.refresh\(\)/.test(before)) {
          offenders.push(file);
        }
      }
    }
    expect(offenders, `опрос обновляет страницу целиком: ${offenders.join(", ")}`).toEqual([]);
  });
});

describe("сборка строк разговора", () => {
  const base: ProThreadMessage = {
    id: "m1",
    side: "CUSTOMER",
    body: "привет",
    deleted: false,
    createdAt: new Date("2026-12-13T10:00:00.000Z"),
    mine: true,
    orderId: null,
    orderEvent: null,
    orderNumber: null,
    slot: null,
    homework: null,
    attachments: [],
    geo: null,
  };

  it("время уезжает в браузер строкой ISO: по нему опрос просит следующую порцию", () => {
    const [row] = proViewRows([base]);
    expect(row.createdAt).toBe("2026-12-13T10:00:00.000Z");
    expect(row.slot).toBeNull();
  });

  it("пометка занятия несёт своё время и свой пояс (правило BN)", () => {
    const [row] = proViewRows([
      {
        ...base,
        slot: {
          id: "s1",
          name: "Хатха-йога",
          startsAt: new Date("2026-12-14T08:30:00.000Z"),
          timezone: "Europe/Prague",
        },
      },
    ]);
    expect(row.slot).toEqual({
      name: "Хатха-йога",
      startsAt: "2026-12-14T08:30:00.000Z",
      timezone: "Europe/Prague",
    });
  });

  it("порядок строк сохраняется: опрос дописывает хвост, а не пересобирает разговор", () => {
    const rows = proViewRows([
      base,
      { ...base, id: "m2", createdAt: new Date("2026-12-13T10:01:00.000Z") },
    ]);
    expect(rows.map((r) => r.id)).toEqual(["m1", "m2"]);
  });
});

/**
 * Граница починки GB (13.12.2026).
 *
 * Чаты обновляют экран своей выборкой, локальным состоянием или `router.refresh()` на
 * редкое нажатие. `revalidatePath` в их действиях — чистая цена: инвалидировать ему
 * нечего (пререндера нет ни у одной страницы, `use cache` не стоит нигде), а весь кэш
 * роутера он сбрасывает, и Next заново префетчит шапку с подвалом. Живой замер:
 * **13 запросов к страницам на одно нажатие** против нуля у того же пути без него.
 */
describe("действия чатов не обновляют страницу с сервера", () => {
  const files = [
    "src/app/actions/specialist-messages.ts",
    "src/app/actions/customer-messages.ts",
    "src/app/actions/company-chat.ts",
    "src/app/api/pro-chat/send/route.ts",
  ];

  it("ни одно действие переписки не зовёт revalidatePath", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const text = stripComments(readFileSync(file, "utf8"));
      if (/revalidatePath\s*\(/.test(text)) offenders.push(file);
    }
    expect(offenders, `переписка обновляет страницы с сервера: ${offenders.join(", ")}`).toEqual([]);
  });

  // Список имён протухает молча: файл переименуют, тест найдёт пустоту и промолчит.
  it("каждый названный файл на месте и остаётся дверью записи", () => {
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      const isDoor = text.includes('"use server"') || /export async function POST/.test(text);
      expect(isDoor, `${file} больше не дверь записи — поправьте список`).toBe(true);
    }
  });
});
