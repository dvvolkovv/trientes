/**
 * Граница слайса EO: у каждого вида события есть подпись во **всех** языках, и подписей
 * для исчезнувших видов нет.
 *
 * Экран автоматизации печатает `t(\`trigger.${kind}\`)` и в ленте событий, и в
 * конструкторе правил, и в выборе видов у адреса оповещения. Забытая подпись выходит на
 * экран ключом — ровно тот дефект, который живой прогон ловил у `TASK_CREATED` в BF, у
 * единиц в DG и у причины отмены в DJ. Пусть падает на тестах, а не на глазах человека.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { AUTOMATION_EVENTS } from "@/lib/automation/events";
import { TRIGGER_CONDITIONS, CONDITION_FIELDS } from "@/lib/automation/rules";
import { EVENT_VARS } from "@/lib/automation/events";

const locales = readdirSync("messages")
  .filter((f) => f.endsWith(".json"))
  .map((f) => f.replace(/\.json$/, ""));

function labels(locale: string): Record<string, string> {
  const raw = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")) as {
    cabinetAutomation?: { trigger?: Record<string, string> };
  };
  return raw.cabinetAutomation?.trigger ?? {};
}

describe("подписи видов события", () => {
  it("локалей не меньше двенадцати — иначе тест проверяет не тот список", () => {
    expect(locales.length).toBeGreaterThanOrEqual(12);
  });

  for (const locale of locales) {
    it(`${locale}: у каждого вида есть подпись`, () => {
      const dict = labels(locale);
      for (const kind of AUTOMATION_EVENTS) {
        expect(dict[kind], `${locale}: нет подписи для ${kind}`).toBeTruthy();
      }
    });

    it(`${locale}: подписей для исчезнувших видов нет`, () => {
      for (const key of Object.keys(labels(locale))) {
        expect(AUTOMATION_EVENTS as readonly string[], `${locale}: лишняя подпись ${key}`).toContain(key);
      }
    });
  }

  it("у каждого вида названы условия и подстановки", () => {
    for (const kind of AUTOMATION_EVENTS) {
      expect(TRIGGER_CONDITIONS[kind], `нет условий у ${kind}`).toBeDefined();
      expect(EVENT_VARS[kind], `нет подстановок у ${kind}`).toBeDefined();
      for (const field of TRIGGER_CONDITIONS[kind]) {
        expect(CONDITION_FIELDS as readonly string[]).toContain(field);
      }
    }
  });
});
