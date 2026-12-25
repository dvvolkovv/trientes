import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  SUPPORTED_LOCALES,
  RTL_LOCALES,
  localeDir,
  intlLocale,
} from "../src/lib/locales";
import {
  swipeStep,
  trackIndex,
  trackTarget,
  deckOffset,
  documentDir,
} from "../src/lib/direction";

/**
 * Письмо справа налево (слайс FH, ТЗ 21).
 *
 * Два разных вопроса, и оба должны падать на сборке, а не на арабском экране:
 * знает ли код о направлении письма и не осталось ли в вёрстке физических
 * утилит направления. Второе — граница по исходникам (приём
 * `tests/outbound-timeouts.test.ts` и `tests/cabinet-back-button.test.ts`):
 * забытое `ml-4` в новом компоненте на латинском экране незаметно, а на
 * арабском сдвигает отступ не в ту сторону.
 */

const SRC = join(process.cwd(), "src");

function files(dir: string, ext: string[]): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p, ext));
    else if (ext.some((e) => name.endsWith(e))) out.push(p);
  }
  return out;
}

const rel = (p: string) => p.slice(process.cwd().length + 1);

/** Строки комментариев: в прозе «страна → профиль» стрелка законна. */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n");
}

/**
 * Чужие части интерфейса (`components/ui/*` — shadcn) и середина экрана.
 *
 * `left-1/2` вместе с `-translate-x-1/2` — это центровка, а не край: логический
 * `start-1/2` в арабском поехал бы вместе с `translate-x`, который направления не
 * знает. Бегущая строка главной двигает себя сама через `translateX`.
 */
const LAYOUT_ALLOW = [
  "src/components/ui/",
  "src/components/home-ticker.tsx",
];

const CENTERING = /(?:left|right)-(?:1\/2|\[50%\]|\[calc)/;

const PHYSICAL =
  /(?<=[\s"'`({:>])-?(?:ml|mr|pl|pr)-[a-z0-9[]|(?<=[\s"'`({:>])text-(?:left|right)(?![a-z-])|(?<=[\s"'`({:>])-?(?:left|right)-[a-z0-9[]|(?<=[\s"'`({:>])border-(?:l|r)(?![a-z])/;

describe("направление письма", () => {
  it("локаль знает своё направление, и `ar` пишется справа налево", () => {
    expect(localeDir("ar")).toBe("rtl");
    expect(localeDir("he")).toBe("rtl");
    expect(intlLocale("he")).toBe("he");
    expect(localeDir("ru")).toBe("ltr");
    expect(localeDir("en")).toBe("ltr");
    // Незнакомое значение (из базы, из адреса) читается как обычное письмо.
    expect(localeDir("klingon")).toBe("ltr");
    for (const l of SUPPORTED_LOCALES) {
      expect(["ltr", "rtl"]).toContain(localeDir(l));
    }
    for (const l of RTL_LOCALES) expect(SUPPORTED_LOCALES).toContain(l);
  });

  it("цифры у арабского остаются латинскими", () => {
    expect(intlLocale("ar")).toBe("ar-u-nu-latn");
    expect(intlLocale("ru")).toBe("ru");
    const formatted = new Intl.NumberFormat(intlLocale("ar")).format(1234.5);
    // Арабо-индийских цифр в выводе быть не должно: `.num` набран JetBrains Mono,
    // у которого таких глифов нет вовсе.
    expect(formatted).not.toMatch(/[٠-٩]/);
    expect(formatted).toMatch(/[0-9]/);
  });

  it("жест и прокрутка слушаются направления", () => {
    // Логические утилиты переворачивают вёрстку сами, а эти два правила — нет.
    expect(swipeStep(-80, "ltr")).toBe(1);
    expect(swipeStep(-80, "rtl")).toBe(-1);
    expect(swipeStep(80, "rtl")).toBe(1);
    // `scrollLeft` в правом письме браузер считает отрицательным.
    expect(trackIndex(-800, 400)).toBe(2);
    expect(trackIndex(800, 400)).toBe(2);
    expect(trackTarget(2, 400, "ltr")).toBe(800);
    expect(trackTarget(2, 400, "rtl")).toBe(-800);
    expect(deckOffset(1, 400, "ltr")).toBe(-400);
    expect(deckOffset(1, 400, "rtl")).toBe(400);
  });

  it("без браузера направление читается как обычное письмо", () => {
    expect(documentDir()).toBe("ltr");
  });

  it("корневая раскладка стоит под отрезком локали и ставит lang и dir", () => {
    // `<html>` должен нести язык и направление: обёртку внутри `<body>` порталы
    // (карточка точки, оверлей баннера) не наследуют.
    expect(existsSync(join(process.cwd(), "src/app/layout.tsx"))).toBe(false);
    const layout = readFileSync(join(SRC, "app/[locale]/layout.tsx"), "utf8");
    expect(layout).toContain("localeDir(locale)");
    expect(layout).toMatch(/<html[\s\S]{0,200}lang=\{locale\}/);
    expect(layout).toMatch(/<html[\s\S]{0,200}dir=\{dir\}/);
  });

  it("сторож физических утилит не пуст: он ловит образцы", () => {
    // Иначе правило выродилось бы в «ничего не нашли, потому что искали не то».
    for (const sample of [
      ' className="ml-4"',
      ' className="md:pr-2"',
      ' className="text-right"',
      ' className="absolute left-3"',
      ' className="border-l border-hairline"',
    ]) {
      expect(PHYSICAL.test(sample)).toBe(true);
    }
    for (const ok of [' className="ms-4"', ' className="text-end"', ' className="border-emerald-500"']) {
      expect(PHYSICAL.test(ok)).toBe(false);
    }
  });

  it("в вёрстке не осталось физических утилит направления", () => {
    const offenders: string[] = [];
    for (const f of files(SRC, [".tsx", ".ts"])) {
      const r = rel(f);
      if (LAYOUT_ALLOW.some((a) => r.startsWith(a))) continue;
      const src = stripComments(readFileSync(f, "utf8"));
      for (const [i, line] of src.split("\n").entries()) {
        if (CENTERING.test(line)) continue;
        if (PHYSICAL.test(line)) offenders.push(`${r}:${i + 1}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("навигационные стрелки рисует компонент, слушающийся направления", () => {
    // Стрелка-глиф в разметке на арабском экране смотрит не туда: «назад» там
    // направо. Исключения: географические повороты маршрута (поворот налево
    // остаётся поворотом налево) и склейка данных внутри строки.
    const allow = [
      "src/components/dir-arrow.tsx",
      "src/components/coin-detail/route-steps-panel.tsx",
      "src/components/coin-detail/street-view-overlay.tsx",
      "src/components/business/company-card.tsx",
      "src/components/warehouse/transit-list.tsx",
      "src/app/[locale]/cabinet/companies/[id]/payments/page.tsx",
    ];
    const offenders: string[] = [];
    for (const f of files(SRC, [".tsx"])) {
      const r = rel(f);
      if (allow.includes(r)) continue;
      if (/[←→]/.test(stripComments(readFileSync(f, "utf8")))) offenders.push(r);
    }
    expect(offenders).toEqual([]);
  });
});
