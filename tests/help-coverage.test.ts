import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  HELP_CARDS,
  helpCard,
  helpKeyForCompanyTile,
  helpKeyForLaunchStep,
  helpKeyForPersonalTile,
  helpTryHref,
  stepNumbers,
  CONSENT_MODULES,
  helpKeyForConsentModule,
} from "@/lib/help/registry";
import { CABINET_TILES } from "@/lib/cabinet/personal-nav";
import { COMPANY_TILES } from "@/lib/cabinet/company-nav";
import { LAUNCH_STEPS } from "@/lib/modules/launch";

const MESSAGES = join(process.cwd(), "messages");
const LOCALES = readdirSync(MESSAGES).filter((f) => f.endsWith(".json"));

function read(file: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(MESSAGES, file), "utf8")) as Record<string, unknown>;
}

function at(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, part) => {
    if (acc && typeof acc === "object" && part in (acc as Record<string, unknown>)) {
      return (acc as Record<string, unknown>)[part];
    }
    return undefined;
  }, obj);
}

const en = read("en.json");

/**
 * Граница справки «ℹ Что это?» (ТЗ аналитика: «ключ справки в реестре модулей и
 * картах плиток; **тест, что у каждой плитки справка есть**»).
 *
 * Без этого теста справка отстаёт молча: плитку добавят, значок нарисуется, а на
 * странице выйдет путь ключа вместо слов — ровно болезнь DG, DJ и BF.
 */
describe("справка у каждой плитки и каждого шага", () => {
  it("у каждой плитки личного кабинета есть карточка", () => {
    const missing = CABINET_TILES.filter((t) => !helpCard(helpKeyForPersonalTile(t.key))).map(
      (t) => t.key,
    );
    expect(missing).toEqual([]);
  });

  it("у каждой плитки кабинета предприятия есть карточка", () => {
    const missing = COMPANY_TILES.filter((t) => !helpCard(helpKeyForCompanyTile(t.key))).map(
      (t) => t.key,
    );
    expect(missing).toEqual([]);
  });

  it("у каждого шага мастера запуска есть карточка", () => {
    const missing = LAUNCH_STEPS.filter((s) => !helpCard(helpKeyForLaunchStep(s)));
    expect(missing).toEqual([]);
  });

  it("ключи карточек не повторяются", () => {
    const keys = HELP_CARDS.map((c) => c.key);
    expect(keys.length).toBe(new Set(keys).size);
  });
});

describe("слова справки", () => {
  it("у каждой карточки есть название раздела, «зачем» и ровно столько шагов, сколько объявлено", () => {
    const problems: string[] = [];
    for (const card of HELP_CARDS) {
      if (typeof at(en, card.labelKey) !== "string") {
        problems.push(`${card.key}: нет подписи раздела (${card.labelKey})`);
      }
      if (typeof at(en, `help.card.${card.key}.why`) !== "string") {
        problems.push(`${card.key}: нет «зачем»`);
      }
      for (const n of stepNumbers(card)) {
        if (typeof at(en, `help.card.${card.key}.s${n}`) !== "string") {
          problems.push(`${card.key}: нет шага ${n}`);
        }
      }
      // Шаг сверх объявленного числа на экран не попадёт — значит он написан
      // впустую, и это тихая потеря текста (правило BK).
      if (at(en, `help.card.${card.key}.s${card.steps + 1}`) !== undefined) {
        problems.push(`${card.key}: шагов в переводах больше, чем ${card.steps}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("лишних карточек в переводах нет", () => {
    const known = new Set(HELP_CARDS.map((c) => c.key));
    const inMessages = Object.keys((at(en, "help.card") ?? {}) as Record<string, unknown>);
    expect(inMessages.filter((k) => !known.has(k))).toEqual([]);
  });

  it("во всех языках карточек столько же, сколько в английском", () => {
    const problems: string[] = [];
    for (const file of LOCALES) {
      if (file === "en.json") continue;
      const loc = read(file);
      const cards = (at(loc, "help.card") ?? {}) as Record<string, unknown>;
      // Пропущенный ключ не падает — загрузчик подмешивает английский как базу
      // (правило уборки AU), поэтому сверяем число, а не существование по одному.
      const missing = HELP_CARDS.filter((c) => !(c.key in cards)).map((c) => c.key);
      if (missing.length) problems.push(`${file}: нет карточек ${missing.slice(0, 3).join(", ")}…`);
    }
    expect(problems).toEqual([]);
  });
});

describe("справка, включающая модуль", () => {
  it("у каждого модуля с согласием есть своя справка", () => {
    for (const m of CONSENT_MODULES) {
      expect(() => helpKeyForConsentModule(m)).not.toThrow();
    }
  });

  it("включаемый модуль совпадает с модулем самой плитки", () => {
    const problems: string[] = [];
    for (const card of HELP_CARDS) {
      if (!card.enablesModule) continue;
      const tile = COMPANY_TILES.find((t) => helpKeyForCompanyTile(t.key) === card.key);
      if (!tile) {
        problems.push(`${card.key}: включает модуль, а плитки предприятия у него нет`);
        continue;
      }
      if (tile.module !== card.enablesModule) {
        problems.push(`${card.key}: включает ${card.enablesModule}, а плитка у модуля ${tile.module}`);
      }
    }
    expect(problems).toEqual([]);
  });
});

describe("кнопка «Попробовать»", () => {
  it("у раздела предприятия без номера предприятия ссылки нет вовсе", () => {
    const card = helpCard("co-payments")!;
    expect(helpTryHref(card, "ru", null)).toBeNull();
    expect(helpTryHref(card, "ru", "cmx1")).toBe("/ru/cabinet/companies/cmx1/payments");
  });

  it("у личного раздела ссылка собирается без предприятия", () => {
    expect(helpTryHref(helpCard("me-payments")!, "ru", null)).toBe("/ru/cabinet/payments");
  });

  it("ведёт на существующий маршрут", () => {
    const problems: string[] = [];
    for (const card of HELP_CARDS) {
      if (!card.tryPath) continue;
      const base =
        card.scope === "me"
          ? join(process.cwd(), "src/app/[locale]/cabinet")
          : join(process.cwd(), "src/app/[locale]/cabinet/companies/[id]");
      const first = card.tryPath.split("/")[0]!.split("#")[0]!;
      let found = false;
      try {
        found = readdirSync(base).includes(first);
      } catch {
        found = false;
      }
      if (!found) problems.push(`${card.key}: нет маршрута ${first}`);
    }
    expect(problems).toEqual([]);
  });
});
