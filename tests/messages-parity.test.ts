import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES, DEFAULT_LOCALE, LOCALE_LABELS } from "@/lib/locales";

/**
 * Границы файла переводов. Загрузчик (`src/i18n.ts`) подмешивает английский как
 * базу, поэтому пропущенный ключ не падает, а тихо выходит на сайт
 * по-английски — такой брак видит только пользователь. Этот тест видит его
 * раньше: новая локаль не считается добавленной, пока файл не повторяет форму
 * английского и не переведён на деле.
 */

type Node = string | string[] | Tree;
type Tree = { [k: string]: Node };

function flatten(node: Node, prefix: string, out: [string, string][]): void {
  if (typeof node === "string") {
    out.push([prefix, node]);
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((item, i) => flatten(item, `${prefix}[${i}]`, out));
    return;
  }
  for (const [k, v] of Object.entries(node)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
}

function load(locale: string): [string, string][] {
  const file = path.join(process.cwd(), "messages", `${locale}.json`);
  const out: [string, string][] = [];
  flatten(JSON.parse(readFileSync(file, "utf8")) as Tree, "", out);
  return out;
}

/**
 * Имена аргументов строки, а не дословные куски в фигурных скобках: с появлением
 * ICU-множественного (`{count, plural, one {# transfer} other {# transfers}}`)
 * дословное сравнение не могло сойтись ни у одного языка по построению — формы
 * там и обязаны быть разными. Граница остаётся той же по смыслу: переводчик,
 * выбросивший `{count}`, по-прежнему падает.
 */
function placeholders(s: string): string {
  const names = new Set<string>();
  for (const m of s.matchAll(/\{\s*([a-zA-Z0-9_]+)\s*(?:,|\})/g)) names.add(m[1]);
  return [...names].sort().join("|");
}

const en = load(DEFAULT_LOCALE);
const enMap = new Map(en);

/**
 * Доля строк, совпадающих с английским. Бренд, тикеры и «API» совпадают
 * законно, поэтому порог с запасом: у самой «английской» из живых локалей
 * (немецкой) это 11 %.
 */
const IDENTICAL_SHARE_MAX = 0.25;

describe("messages parity", () => {
  for (const locale of SUPPORTED_LOCALES) {
    describe(locale, () => {
      it("has a messages file", () => {
        expect(existsSync(path.join(process.cwd(), "messages", `${locale}.json`))).toBe(true);
      });

      it("has a label in the language switcher", () => {
        expect(LOCALE_LABELS[locale]?.trim().length).toBeGreaterThan(1);
      });

      if (locale === DEFAULT_LOCALE) return;

      const theirs = load(locale);
      const map = new Map(theirs);

      it("covers every English key", () => {
        expect(en.filter(([k]) => !map.has(k)).map(([k]) => k)).toEqual([]);
      });

      it("has no keys the English file lacks", () => {
        expect(theirs.filter(([k]) => !enMap.has(k)).map(([k]) => k)).toEqual([]);
      });

      it("keeps every placeholder of every string", () => {
        const broken = en
          .filter(([k, v]) => map.has(k) && placeholders(map.get(k) as string) !== placeholders(v))
          .map(([k]) => k);
        expect(broken).toEqual([]);
      });

      it("is actually translated, not an English copy", () => {
        const identical = en.filter(([k, v]) => map.get(k) === v).length;
        expect(identical / en.length).toBeLessThan(IDENTICAL_SHARE_MAX);
      });
    });
  }
});

/**
 * Английский текст, доживший до неанглийской локали.
 *
 * Прежняя граница меряла долю строк, дословно равных английским, — и пропускала
 * ровно то, что видит человек: одну непереведённую фразу среди десяти тысяч
 * переведённых. Хуже того, правка английского оригинала делала такую строку
 * невидимой и для доли: `cryptoMap.dataNote` лежала по-английски в восьми
 * языках и не считалась совпадением, потому что сам английский с тех пор
 * дописали (находка BQ: идемпотентный прогон переводов изменённую строку не
 * освежает).
 *
 * Опознаём по служебным словам английского — артиклям, предлогам и
 * местоимениям: ими полна любая английская фраза и не полна ни одна чужая.
 * Набор отобран по живым файлам: `not` выброшено (по-турецки это «заметка»),
 * `was`/`will` тоже (по-немецки это «что» и «хочет»). Плейсхолдеры снимаются до
 * поиска — иначе `{was}` и `{when}` ловили бы каждую локаль разом.
 */
const ENGLISH_STOP_WORDS = new Set([
  "the", "and", "from", "with", "your", "this", "that", "have", "been", "only",
  "what", "which", "their", "they", "who", "each", "into", "about", "after",
  "before", "between", "during", "there", "these", "those", "than", "does",
  "done", "we", "our",
]);

function englishStopWords(s: string): string[] {
  const tokens = s.replace(/\{[^}]*\}/g, " ").toLowerCase().match(/[a-z]{2,}/g) ?? [];
  return [...new Set(tokens.filter((w) => ENGLISH_STOP_WORDS.has(w)))];
}

/**
 * Имена собственные и единицы, которые латиницей законны в любом языке. Список
 * закрытый и короткий нарочно: он и есть ответ на вопрос «что мы не переводим»
 * (решение AU — названия магазинов приложений, сетей и аббревиатуры). Слово, в
 * нём не названное, в локали с иной письменностью означает непереведённую
 * строку либо чужой язык, положенный прогоном не в тот файл.
 */
const LATIN_ALLOWED = new Set([
  "Bitcoin", "CoinGecko", "coingecko", "Cosmos", "Discord", "GitHub",
  "Lightning", "Nominatim", "OpenStreetMap", "Reddit", "Shopify", "Substrate",
  "Telegram", "Trientes", "Twitter", "WhatsApp", "WooCommerce", "YouTube",
  // Учётные программы выгрузки журнала (слайс KA): «Online» — часть имени «QuickBooks Online».
  "Xero", "QuickBooks", "Online",
  // Наш сервис учёта (слайс KG): «Books» — часть имени «Trientes Books».
  "Books",
  "fl", "oz", "gal",
]);

/** Письменность локали: строка без единого её знака и со словами латиницей — брак. */
const OWN_SCRIPT: Record<string, RegExp> = {
  ru: /[Ѐ-ӿ]/,
  ar: /[؀-ۿ]/,
  ja: /[぀-ヿ一-鿿]/,
  ko: /[가-힯]/,
  "zh-CN": /[一-鿿]/,
};

describe("messages: английский текст в чужом файле", () => {
  for (const locale of SUPPORTED_LOCALES) {
    if (locale === DEFAULT_LOCALE) continue;
    const file = path.join(process.cwd(), "messages", `${locale}.json`);
    if (!existsSync(file)) continue;
    const rows = load(locale);

    it(`${locale}: ни одной английской фразы`, () => {
      const bad = rows
        .filter(([, value]) => englishStopWords(value).length >= 2)
        .map(([key, value]) => `${key} = ${JSON.stringify(value.slice(0, 80))}`);
      expect(bad).toEqual([]);
    });

    const script = OWN_SCRIPT[locale];
    if (!script) continue;

    it(`${locale}: ни одного слова латиницей вне списка имён`, () => {
      const bad: string[] = [];
      for (const [key, value] of rows) {
        if (script.test(value)) continue;
        const words = (value.replace(/\{[^}]*\}/g, " ").match(/[A-Za-z][A-Za-zÀ-ɏ]{2,}/g) ?? [])
          .filter((w) => w !== w.toUpperCase() && !LATIN_ALLOWED.has(w));
        if (words.length) bad.push(`${key} = ${JSON.stringify(value.slice(0, 80))} → ${words.join(", ")}`);
      }
      expect(bad).toEqual([]);
    });
  }
});

/**
 * Прогон переводов **срезает финальные точки**: живой замер 23.12.2026 нашёл 11 160 строк по
 * четырнадцати языкам, где английская фраза кончается точкой, а перевод — ничем. На экране
 * это читается обрывом (подвал, описания для поисковика, подсказки форм).
 *
 * Болезнь системная, поэтому её держит граница, а не память: без неё точки уедут снова с
 * первым же прогоном (та же причина, по которой список локалей охраняется типом — AU).
 */
const CLOSERS = "»\"'’”』）)]】、";
const ENDERS = ".。！？!?…：:";

function endsSentence(text: string): boolean {
  let s = text.trimEnd();
  while (s && CLOSERS.includes(s[s.length - 1])) s = s.slice(0, -1).trimEnd();
  return s.length > 0 && ENDERS.includes(s[s.length - 1]);
}

describe("messages: перевод не теряет конец фразы", () => {
  const en = new Map(load("en"));
  for (const locale of SUPPORTED_LOCALES.filter((l) => l !== DEFAULT_LOCALE)) {
    it(locale, () => {
      const lost: string[] = [];
      for (const [key, t] of load(locale)) {
        const value = en.get(key);
        // Короткие строки — подписи кнопок и заголовки: точка им не нужна.
        if (!value || value.length < 25 || !value.trimEnd().endsWith(".")) continue;
        if (!t.trim()) continue;
        if (!endsSentence(t)) lost.push(key);
      }
      expect(lost.slice(0, 12), `фразы без конца: ${lost.length}`).toEqual([]);
    });
  }
});
