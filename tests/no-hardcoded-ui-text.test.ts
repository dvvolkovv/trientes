import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * «Все тексты интерфейса — только из файлов перевода, проверка в сборке» — ТЗ
 * аналитика, раздел «Языки», и это единственный его пункт, который нельзя
 * исполнить списком языков: подпись, вписанная в разметку, выходит на экран
 * **на всех** пятнадцати языках сразу и видна только тому, кто откроет страницу
 * на чужом языке.
 *
 * Живой прогон слайса HF поймал шесть таких подписей, живших с фазы 1: «Coins»
 * и «Settings» в шапке, «Markets», «Coins», «Account», «Data» в подвале — на
 * польской главной английское «Coins» стояло между «Giełdy» и «Rynki».
 * Обход GU их пропустил, потому что искал кириллицу и смотрел не те узлы.
 *
 * Правило узкое нарочно: ловится **текстовый узел JSX** перед закрывающим
 * тегом — то, что человек читает. Значения свойств (`placeholder="BTC"`),
 * промпты моделям и тексты в лог сюда не входят: первые проверены разбором GU,
 * вторые — инструкции чужой службе, а не подписи экрана.
 */
const ROOT = path.resolve(__dirname, "..");

/** Текст между `>` и `</` — то, что видит человек. Дженерики (`Promise<void>`) так не пишутся. */
const TEXT_NODE = />\s*([A-Za-zА-Яа-яЁё][A-Za-zА-Яа-яЁё '’\-.,&/]{1,60})\s*<\//g;

/**
 * Что текстом интерфейса не является. Список короткий нарочно: он сам отвечает
 * на вопрос «чего мы не переводим» (решение AU).
 */
const ALLOWED = new Set([
  // Знак и домены проекта.
  "trientes",
  "trientes.com",
  "trientes.org",
  // Имена собственные и магазины приложений (решение AU).
  "App Store",
  "Play Store",
  "Lightning",
  "Trientes",
]);

/**
 * Превью для соцсетей рисуются satori и английские по построению: картинку
 * чужой паук берёт одну на все языки (решение AU, слайс CQ).
 */
const ALLOWED_FILES = new Set(["opengraph-image.tsx", "twitter-image.tsx", "icon.tsx"]);

function tsxFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === "node_modules") continue;
      tsxFiles(p, out);
    } else if (name.endsWith(".tsx")) out.push(p);
  }
  return out;
}

/** Комментарии снимаются до поиска: пояснение к этому же правилу ловило само себя (уроки GA, GO, GU). */
export function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

export function hardcodedTexts(source: string): string[] {
  const found: string[] = [];
  for (const m of stripComments(source).matchAll(TEXT_NODE)) {
    const text = m[1].trim();
    if (ALLOWED.has(text)) continue;
    // Одно слово заглавными или знаки — это тикер, аббревиатура или разделитель.
    if (/^[A-Z0-9 .·\-/]+$/.test(text)) continue;
    // Нужны хотя бы две буквы подряд: «·», «—», «0.1.0» подписью не являются.
    if (!/[A-Za-zА-Яа-яЁё]{2}/.test(text)) continue;
    found.push(text);
  }
  return found;
}

describe("подписи экрана живут в файлах перевода", () => {
  it("в разметке нет вписанного текста", () => {
    const offenders: string[] = [];
    for (const file of tsxFiles(path.join(ROOT, "src"))) {
      if (ALLOWED_FILES.has(path.basename(file))) continue;
      const texts = hardcodedTexts(readFileSync(file, "utf8"));
      for (const text of texts) offenders.push(`${path.relative(ROOT, file)}: «${text}»`);
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });

  /**
   * У сторожа есть свой сторож: правило, которое ничего не ловит, выглядит
   * зелёным ровно так же, как правило, которому нечего ловить (урок GC).
   */
  it("правило ловит подставную подпись и не ловит законную", () => {
    expect(hardcodedTexts("<div>Coins</div>")).toEqual(["Coins"]);
    expect(hardcodedTexts("<span>\n  Настройки\n</span>")).toEqual(["Настройки"]);
    expect(hardcodedTexts("<div>{t(\"coins\")}</div>")).toEqual([]);
    expect(hardcodedTexts("<span>trientes</span>")).toEqual([]);
    expect(hardcodedTexts("<span>BTC</span>")).toEqual([]);
    expect(hardcodedTexts("<span>·</span>")).toEqual([]);
    // Комментарий с примером подписи правилом не считается.
    expect(hardcodedTexts("{/* было <div>Coins</div> */}\n<div>{t(\"coins\")}</div>")).toEqual([]);
  });
});
