/**
 * Как часто спрашивать пару нашего обмена: по её собственной активности.
 *
 * Слайс CX читал все пары монеты каждым прогоном, а прогон ходил раз в час:
 * человек, сделавший обмен, до часа не видел его в карточке, и наоборот —
 * сделка, выпавшая из суточного окна, до часа висела в ней как сегодняшняя
 * (живой случай 4 декабря: обмен USDC→TAL в 17:00 попал в карточку в 17:50, а
 * рядом всё это время стояли $508 от сделки, выпавшей из окна в 17:40).
 *
 * Чаще ходить нельзя было по честной причине: зона `swap_candles` на rpc2
 * пропускает 30 запросов в минуту (замер 4 декабря: всплеск 24, дальше ровно
 * один в две секунды), а полный обход — 103 пары. С паузой 2,2 с он занимал
 * четыре минуты и съедал почти всю зону, то есть мешал живым людям на
 * `/exchange`.
 *
 * Выход нашёлся в самом ответе службы: она отдаёт **весь ряд** — 601 часовую
 * свечу, двадцать пять суток, — значит одним чтением видна вся история пары.
 * Живой замер 4 декабря: из 103 пар карточек когда-либо торговали **десять**,
 * остальные девяносто три молчат двадцать пять суток. Поэтому пара, у которой
 * сделки были, спрашивается часто, а молчащая — редко; и первая же её сделка
 * переводит её в частые сама.
 *
 * Срок молчащей пары — это и есть честная цена решения: её первая сделка видна
 * не сразу, а в течение `DEX_DORMANT_TTL_MS`. Карточка говорит это словами, а
 * не умалчивает.
 */

import type { DexCandle } from "@/lib/dex-candles";

/** Пара, у которой сделки были: спрашиваем часто. */
export const DEX_ACTIVE_TTL_MS = 2 * 60 * 1000;

/** Пара, не торговавшая за весь ряд службы: спрашиваем редко. */
export const DEX_DORMANT_TTL_MS = 30 * 60 * 1000;

/** Прочитанное окно пары вместе с тем, когда мы его прочитали. */
export type DexWindowEntry = {
  /** Объём за окно в базовой монете пары. */
  base: number;
  /** Он же в котируемой: монета карточки стоит в паре то базой, то котировкой. */
  quote: number;
  /**
   * Последняя сделка пары за весь ряд, мс эпохи; `null` — за двадцать пять
   * суток ни одной. Признак берётся из того же ответа и бесплатно.
   */
  lastTradeAt: number | null;
  /** Когда мы это прочитали, мс эпохи. Штамп строки разбивки — он, а не «сейчас». */
  readAt: number;
};

/**
 * Последняя сделка в ряду. Ряд упорядочен по времени (это проверяет разбор), и
 * нулевой объём сделкой не является: служба отдаёт свечу на каждый час, в том
 * числе на час без сделок.
 */
export function lastTradeAtOf(candles: readonly DexCandle[]): number | null {
  for (let i = candles.length - 1; i >= 0; i--) {
    if (candles[i].volume > 0) return candles[i].time * 1000;
  }
  return null;
}

/** Срок годности окна: по активности пары, а не один на всех. */
export function pairTtlMs(lastTradeAt: number | null): number {
  return lastTradeAt == null ? DEX_DORMANT_TTL_MS : DEX_ACTIVE_TTL_MS;
}

/**
 * Годно ли прочитанное окно. Запись из будущего годной не считается: часы
 * могли переставить, и такая запись иначе не обновилась бы никогда.
 */
export function isWindowFresh(entry: DexWindowEntry, nowMs: number): boolean {
  const age = nowMs - entry.readAt;
  if (age < 0) return false;
  return age < pairTtlMs(entry.lastTradeAt);
}

/** Карта окон по ключу пары: то, что переживает перезапуск воркера. */
export type DexWindowStore = Record<string, DexWindowEntry>;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const finite = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

/**
 * Разбор сохранённой карты. Негодная запись читается как «такой нет», а не
 * чинится догадкой: лишнее чтение дешевле выдуманного числа.
 */
export function parseWindowStore(raw: unknown): DexWindowStore {
  if (!isObject(raw)) return {};
  const out: DexWindowStore = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!isObject(value)) continue;
    const base = finite(value.base);
    const quote = finite(value.quote);
    const readAt = finite(value.readAt);
    if (base == null || quote == null || readAt == null) continue;
    if (base < 0 || quote < 0 || readAt <= 0) continue;
    // Явный `null` — «сделок не было», и это годная запись. Мусор — не «не
    // было»: приняв его за null, мы перевели бы торгующую пару в редкий срок и
    // вернулись бы к той же слепоте, из-за которой весь этот модуль и появился.
    let lastTradeAt: number | null = null;
    if (value.lastTradeAt !== null && value.lastTradeAt !== undefined) {
      const parsed = finite(value.lastTradeAt);
      if (parsed == null || parsed <= 0) continue;
      lastTradeAt = parsed;
    }
    out[key] = { base, quote, lastTradeAt, readAt };
  }
  return out;
}

/** Сколько пар карты считаются активными. Нужно числу в логе прогона. */
export function countActive(store: DexWindowStore): number {
  return Object.values(store).filter((e) => e.lastTradeAt != null).length;
}
