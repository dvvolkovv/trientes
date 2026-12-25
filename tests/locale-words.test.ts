import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { SUPPORTED_LOCALES, DEFAULT_LOCALE } from "@/lib/locales";

/**
 * Слова, за которыми закреплён смысл, и английский текст внутри перевода (починка IC).
 *
 * Прежние границы не видели двух вещей, и обе нашлись живой проверкой 21 декабря.
 *
 * Первая: **чужое слово**. По-немецки личный кабинет звался «Kabinett» (кабинет министров
 * или шкаф) и 35 раз английским «Cabinet» прямо в немецкой прозе; по-корейски «캐비닛», по
 * -японски «キャビネット» — транслитерация, то есть мебель; по-турецки «Kabin» — кабина
 * самолёта. Доля совпадений с английским такое не ловит: строка переведена, просто не тем
 * словом (болезнь BQ по языкам).
 *
 * Вторая: **английский хвост внутри переведённой строки**. Сторож GU проверял строку
 * целиком — «ни одного слова латиницей» у локалей со своей письменностью, — и пропускал
 * смешанное: `notify.companyOffer.offer.body` в корейском кончался словами «Open your
 * cabinet to accept, decline or reply», а строка содержала хангыль и потому не
 * проверялась вовсе. Здесь ищутся латинские цепочки **внутри** строки.
 */

type Node = string | string[] | { [k: string]: Node };

function flatten(node: Node, prefix: string, out: [string, string][]): void {
  if (typeof node === "string") return void out.push([prefix, node]);
  if (Array.isArray(node)) return void node.forEach((v, i) => flatten(v, `${prefix}[${i}]`, out));
  for (const [k, v] of Object.entries(node)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
}

function load(locale: string): [string, string][] {
  const file = path.join(process.cwd(), "messages", `${locale}.json`);
  const out: [string, string][] = [];
  flatten(JSON.parse(readFileSync(file, "utf8")) as Node, "", out);
  return out;
}

/**
 * Запрещённые слова локали: что именно нельзя сказать и почему. Правило узкое — только
 * слова, за которыми закреплён чужой смысл; общий «английский» ловит соседний сторож.
 */
const BANNED: Record<string, { re: RegExp; why: string }[]> = {
  de: [{ re: /\bKabinett\b|\bCabinet\b/, why: "личный кабинет по-немецки «Mein Konto»" }],
  fr: [{ re: /\bcabinets?\b/i, why: "личный кабинет по-французски «espace personnel»" }],
  es: [{ re: /\bgabinete\b/i, why: "личный кабинет по-испански «panel»" }],
  "pt-BR": [{ re: /\bgabinete\b/i, why: "личный кабинет по-португальски «painel»" }],
  tr: [{ re: /\bkabin(i|im|iniz)?\b/i, why: "«kabin» — кабина самолёта; кабинет это «panel»" }],
  ko: [{ re: /캐비닛/, why: "«캐비닛» — мебель; кабинет это «마이페이지»" }],
  ja: [{ re: /キャビネット/, why: "«キャビネット» — мебель; кабинет это «マイページ»" }],
  he: [{ re: /קבינט/, why: "«קבינט» — правительство или мебель; кабинет это «האזור האישי»" }],
  id: [{ re: /\bkabinet\b/i, why: "«kabinet» — кабинет министров; личный кабинет это «akun saya»" }],
  eu: [{ re: /\bkabinete\b/i, why: "«kabinete» — кабинет министров; личный кабинет это «nire kontua»" }],
};

/** Латиница, законная в любом языке: имена собственные, единицы, форматы. */
const LATIN_OK = new Set([
  "Trientes", "Bitcoin", "Taler", "Polkadot", "Kusama", "Ethereum", "Cosmos", "Substrate",
  "Telegram", "Discord", "GitHub", "Twitter", "Reddit", "WhatsApp", "YouTube", "Shopify",
  "WooCommerce", "OpenStreetMap", "Nominatim", "CoinGecko", "Lightning", "App", "Store",
  "Google", "Play", "Apple", "Digital", "Product", "Passport", "Visa", "Mastercard",
  "name", "brand", "category", "offers", "rating", "price", "schema", "org",
  "few", "many", "other", "one", "two", "zero", "plural", "select", "number", "date", "time",
]);

/** Локали со своей письменностью: там латинская цепочка почти всегда непереведённый кусок. */
const OWN_SCRIPT: Record<string, RegExp> = {
  ru: /[Ѐ-ӿ]/,
  ar: /[؀-ۿ]/,
  ja: /[぀-ヿ一-鿿]/,
  ko: /[가-힯]/,
  "zh-CN": /[一-鿿]/,
  he: /[֐-׿]/,
};

/** Цепочка из трёх и более латинских слов подряд — предложение, а не название. */
function latinChains(value: string): string[] {
  const stripped = value.replace(/\{[^}]*\}/g, " ");
  const out: string[] = [];
  for (const chain of stripped.match(/(?:[A-Za-z][A-Za-z'’-]+\s+){2,}[A-Za-z][A-Za-z'’-]+/g) ?? []) {
    const words = chain.trim().split(/\s+/);
    if (words.every((w) => LATIN_OK.has(w) || w === w.toUpperCase())) continue;
    out.push(chain.trim());
  }
  return out;
}

describe("messages: слово со своим смыслом", () => {
  for (const locale of SUPPORTED_LOCALES) {
    const rules = BANNED[locale];
    if (!rules) continue;
    const file = path.join(process.cwd(), "messages", `${locale}.json`);
    if (!existsSync(file)) continue;
    const rows = load(locale);
    it(`${locale}: чужих слов нет`, () => {
      const bad: string[] = [];
      for (const [key, value] of rows) {
        for (const rule of rules) {
          if (rule.re.test(value)) bad.push(`${key} = ${JSON.stringify(value.slice(0, 70))} — ${rule.why}`);
        }
      }
      expect(bad).toEqual([]);
    });
  }
});

describe("messages: английский хвост внутри перевода", () => {
  for (const locale of SUPPORTED_LOCALES) {
    if (locale === DEFAULT_LOCALE) continue;
    const script = OWN_SCRIPT[locale];
    if (!script) continue;
    const file = path.join(process.cwd(), "messages", `${locale}.json`);
    if (!existsSync(file)) continue;
    const rows = load(locale);
    it(`${locale}: ни одной латинской фразы внутри строки`, () => {
      const bad: string[] = [];
      for (const [key, value] of rows) {
        const chains = latinChains(value);
        if (chains.length) bad.push(`${key} = ${JSON.stringify(value.slice(0, 70))} → ${chains.join(" / ")}`);
      }
      expect(bad).toEqual([]);
    });
  }
});

describe("сторож проверен образцами", () => {
  it("ловит чужое слово", () => {
    expect(BANNED.de!.some((r) => r.re.test("Zurück zum Cabinet"))).toBe(true);
    expect(BANNED.de!.some((r) => r.re.test("Zurück zum Konto"))).toBe(false);
    expect(BANNED.ko!.some((r) => r.re.test("캐비닛으로 돌아가기"))).toBe(true);
  });

  it("ловит английский хвост и не ловит имена", () => {
    expect(latinChains("{company}가 메시지를 보냈습니다 Open your cabinet to accept")).toHaveLength(1);
    expect(latinChains("Trientes Digital Product Passport 형식")).toHaveLength(0);
    expect(latinChains("가격은 schema.org Product로 표시됩니다")).toHaveLength(0);
  });
});
