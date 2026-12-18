import { describe, expect, it } from "vitest";
import { COMPANY_TILES, GROUP_ICONS } from "@/lib/cabinet/company-nav";
import { CABINET_TILES } from "@/lib/cabinet/personal-nav";
import { LINE_ICON_PATHS, type LineIconName } from "@/lib/ui/line-icons";

/**
 * Значок = один смысл (ТЗ аналитика, раздел «Навигация»).
 *
 * Прежде знак плитки был строкой-эмодзи, и повторов жило восемь: 🧾 стоял и у
 * кассы, и у журнала предприятия, 🤝 — сразу у трёх разделов, 🎁 — у
 * рекомендаций и у лояльности. ТЗ просит «тест не пускает повторы»; надёжнее
 * оказалось сделать повтор видимым: плитка называет знак именем из закрытого
 * набора, а этот тест требует, чтобы внутри одного реестра имя не повторялось.
 *
 * Между реестрами повтор допустим и осмыслен: расписание занятий в кабинете
 * предприятия и свои записи в личном — один смысл, и разные знаки у них сбивали
 * бы с толку. Поэтому реестры проверяются порознь.
 */
function duplicates(rows: { key: string; icon: LineIconName }[]): string[] {
  const byIcon = new Map<string, string[]>();
  for (const row of rows) {
    const keys = byIcon.get(row.icon) ?? [];
    keys.push(row.key);
    byIcon.set(row.icon, keys);
  }
  return [...byIcon.entries()]
    .filter(([, keys]) => keys.length > 1)
    .map(([icon, keys]) => `${icon}: ${keys.join(", ")}`);
}

describe("знаки плиток кабинета", () => {
  it("у плиток предприятия нет двух одинаковых знаков", () => {
    expect(duplicates(COMPANY_TILES)).toEqual([]);
  });

  it("у личных плиток нет двух одинаковых знаков", () => {
    expect(duplicates(CABINET_TILES)).toEqual([]);
  });

  it("у групп предприятия нет двух одинаковых знаков", () => {
    const rows = Object.entries(GROUP_ICONS).map(([key, icon]) => ({ key, icon }));
    expect(duplicates(rows)).toEqual([]);
  });

  /**
   * Второй охранник набора: два имени с одним и тем же рисунком — тот же повтор
   * смысла, только спрятанный за именами. Без него набор обманул бы первый тест.
   */
  it("в наборе нет двух имён с одинаковым рисунком", () => {
    const byPath = new Map<string, string[]>();
    for (const [name, path] of Object.entries(LINE_ICON_PATHS)) {
      const names = byPath.get(path) ?? [];
      names.push(name);
      byPath.set(path, names);
    }
    const same = [...byPath.values()].filter((names) => names.length > 1).map((n) => n.join(" = "));
    expect(same).toEqual([]);
  });

  /** Эмодзи на плитках не осталось: знак рисуется линией и принимает цвет строки. */
  it("каждое имя знака есть в наборе", () => {
    const unknown = [...COMPANY_TILES, ...CABINET_TILES]
      .filter((t) => !(t.icon in LINE_ICON_PATHS))
      .map((t) => `${t.key} → ${t.icon}`);
    expect(unknown).toEqual([]);
  });
});
