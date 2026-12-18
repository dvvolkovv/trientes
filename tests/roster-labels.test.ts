import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import en from "../messages/en.json";

/**
 * Граница слов рабочего листа группы (слайс GZ).
 *
 * Живой прогон 18.12.2026 нашёл на экране ключ вместо слов
 * (`CABINETCLASSES.NOTE.HEADING`) — та же болезнь, что единицы в DG, причина отмены в DJ
 * и `TASK_CREATED` в BF. Экран карточки ученика это место, где человек решает судьбу
 * чужого прихода и чужих контактов, и ключ там хуже пустоты.
 *
 * Поэтому забытая подпись падает на сборке: статические вызовы собираются обходом
 * исходника, а семейства ключей, которые собираются из данных (состояние записи,
 * оплата, вкладки, коды отказа), перечислены поимённо — их статический обход не видит.
 */
const SRC = path.join(process.cwd(), "src/components/classes/roster-board.tsx");

function dict(): Record<string, unknown> {
  return en as unknown as Record<string, unknown>;
}

function has(key: string): boolean {
  let cur: unknown = dict();
  for (const part of key.split(".")) {
    if (typeof cur !== "object" || cur === null || !(part in (cur as Record<string, unknown>))) return false;
    cur = (cur as Record<string, unknown>)[part];
  }
  return typeof cur === "string";
}

/** Семейства, которые собираются из данных: обход исходника видит только приставку. */
const DYNAMIC: readonly string[] = [
  // `stateKey()` — подпись состояния записи.
  "cabinetClasses.state.booked",
  "cabinetClasses.state.attended",
  "cabinetClasses.state.noShow",
  "cabinetClasses.state.cancelled",
  "cabinetClasses.state.cancelledBySeller",
  // Оплата (FZ): «none» на экран не идёт — чип рисуется только у названного состояния.
  "cabinetClasses.pay.staff.awaiting_cash",
  "cabinetClasses.pay.staff.awaiting_online",
  "cabinetClasses.pay.staff.paid_cash",
  "cabinetClasses.pay.staff.paid_online",
  "cabinetClasses.pay.staff.pass",
  // Две страницы смены.
  "cabinetClasses.roster.tab.mark",
  "cabinetClasses.roster.tab.talk",
  // Коды отказа всех четырёх дверей слайса плюс отказы нитки (DB) и запасной «unknown».
  ...[
    "unauth",
    "forbidden",
    "not_found",
    "empty",
    "too_many",
    "too_soon",
    "already_shared",
    "no_contacts",
    "status_invalid",
    "body_required",
    "body_too_long",
    "daily_limit",
    "unanswered_limit",
    "blocked",
    "profile_off",
    "self_thread",
    "unknown",
  ].map((r) => `cabinetClasses.roster.err.${r}`),
];

describe("подписи рабочего листа группы (слайс GZ)", () => {
  const src = fs.readFileSync(SRC, "utf8");

  it("у каждого статического ключа экрана есть слова", () => {
    const missing: string[] = [];
    for (const [fn, area] of [
      ["t", "cabinetClasses.roster"],
      ["tc", "cabinetClasses"],
    ] as const) {
      const re = new RegExp(`\\b${fn}\\("([^"]+)"`, "g");
      for (const m of src.matchAll(re)) {
        const key = `${area}.${m[1]}`;
        if (!has(key)) missing.push(key);
      }
    }
    expect(missing.sort()).toEqual([]);
  });

  it("у каждого ключа, собранного из данных, есть слова", () => {
    expect(DYNAMIC.filter((k) => !has(k))).toEqual([]);
  });

  it("обход исходника вообще что-то находит", () => {
    // Сторож сторожа: правило, которое ничего не ищет, не охраняет ничего (урок GC).
    expect(src.match(/\bt\("([^"]+)"/g)?.length ?? 0).toBeGreaterThan(20);
    expect(src.match(/\btc\("([^"]+)"/g)?.length ?? 0).toBeGreaterThan(3);
  });
});
