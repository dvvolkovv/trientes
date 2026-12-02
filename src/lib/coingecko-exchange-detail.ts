/**
 * Пары и монеты биржи — у CoinGecko, то есть бесплатно.
 *
 * Зачем файл. Числа карточки биржи (`pairsCount`, `currencies`, таблица пар)
 * проект брал у **CoinPaprika** — единственной службы с месячным запасом
 * (20 000, наш потолок 16 000). У 400 бирж из 542 этих чисел в базе не было
 * вовсе, поэтому страница дозаказывала их при отрисовке, и обход каталога
 * роботом стоил нам вызова на каждую страницу: 2 декабря отчёт обещал стену
 * 21 декабря, а разбор лога показал, что две трети запаса жгут пауки.
 *
 * Разведка того же дня показала, что `GET /exchanges/{id}` у CoinGecko отдаёт
 * ровно те же числа и сто главных пар с объёмом в долларах — а месячного запаса
 * у неё нет вовсе, ограничена только частота.
 *
 * **Объём биржи здесь не читается, и это главное решение файла.** Его пишет
 * список `/exchanges` каждые полчаса, у числа один автор (правило BI), и второй
 * автор того же числа разошёлся бы с первым в первую же минуту.
 */

import { cgGet } from "@/lib/coingecko-http";

/** Пара биржи так, как её держит наша таблица рынков. */
export type CgExchangeMarket = {
  pair: string;
  baseSymbol: string;
  quoteSymbol: string;
  priceUsd: number;
  volumeUsd24h: number;
  /** Служба сама назвала пару подозрительной или замершей. */
  outlier: boolean;
  marketUrl: string | null;
  lastTradedAt: Date | null;
};

export type CgExchangeDetail = {
  name: string;
  /** Число пар у биржи целиком; `null` — служба о нём молчит, и это не ноль. */
  pairsCount: number | null;
  currencies: number | null;
  /** Сто главных пар по объёму — та страница, которую отдаёт служба. */
  markets: CgExchangeMarket[];
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const posNum = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;

/**
 * Счётное поле. Ноль числом не считается: живой случай 2 декабря — у `lcx`
 * служба отдаёт `pairs: 0`, `coins: 0` и пустой список тикеров, то есть молчит
 * о них, а «0 пар» на карточке читалось бы как утверждение (то же решение, что
 * `levelFor(null)` в BD).
 */
const intOrNull = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null;

const SYMBOL = /^[A-Za-z0-9._-]{1,24}$/;

/** Штамп сделки: битый разбирать нельзя, но пару он не роняет. */
function stamp(v: unknown): Date | null {
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t) : null;
}

function parseTicker(raw: unknown): CgExchangeMarket | null {
  if (!isObject(raw)) return null;
  const base = typeof raw.base === "string" ? raw.base.trim() : "";
  const quote = typeof raw.target === "string" ? raw.target.trim() : "";
  if (!SYMBOL.test(base) || !SYMBOL.test(quote)) return null;

  const priceUsd = posNum(isObject(raw.converted_last) ? raw.converted_last.usd : null);
  const volumeUsd24h = posNum(isObject(raw.converted_volume) ? raw.converted_volume.usd : null);
  // Строка без цены или без объёма в таблице ничего не говорит.
  if (priceUsd === null || volumeUsd24h === null) return null;

  const url = typeof raw.trade_url === "string" && /^https?:\/\//i.test(raw.trade_url) ? raw.trade_url : null;
  return {
    pair: `${base.toUpperCase()}/${quote.toUpperCase()}`,
    baseSymbol: base.toUpperCase(),
    quoteSymbol: quote.toUpperCase(),
    priceUsd,
    volumeUsd24h,
    outlier: raw.is_anomaly === true || raw.is_stale === true,
    marketUrl: url,
    lastTradedAt: stamp(raw.last_traded_at),
  };
}

/** Разбор ответа. Не наш ответ — `null`, а не половина чисел. */
export function parseCgExchangeDetail(raw: unknown): CgExchangeDetail | null {
  if (!isObject(raw)) return null;
  if (typeof raw.name !== "string" || raw.name.trim() === "") return null;

  const markets: CgExchangeMarket[] = [];
  if (Array.isArray(raw.tickers)) {
    for (const t of raw.tickers) {
      const m = parseTicker(t);
      if (m) markets.push(m);
    }
  }

  return {
    name: raw.name.trim(),
    pairsCount: intOrNull(raw.pairs),
    currencies: intOrNull(raw.coins),
    markets,
  };
}

/** Срок: фоновое чтение, тот же, что у остальных прогонов CoinGecko. */
export async function fetchCgExchangeDetail(id: string): Promise<CgExchangeDetail | null> {
  const raw = await cgGet(`/exchanges/${encodeURIComponent(id)}`, {});
  return parseCgExchangeDetail(raw);
}
