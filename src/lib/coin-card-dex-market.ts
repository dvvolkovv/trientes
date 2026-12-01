/**
 * Рынок нашего собственного обмена в карточке монеты.
 *
 * Слайс C сверяет заявленные рынки со снимками бирж, и у монеты, которой нет ни
 * на одной бирже, цены не появляется никогда: у Taler рынков было ноль, а
 * значит ни цены, ни индекса, ни графика. При этом обмен на trientes.org этой
 * парой торгует — цену объявляет сам чейн.
 *
 * Поэтому рынок заявляем мы, а не проект, и значение пишет тот же код, что его
 * прочитал: у биржевых рынков автор цены — сверка слайса C, у этого — сеть.
 * Чтобы два автора не спорили за одну строку, рынок помечен именем биржи
 * `OWN_DEX_NAME`, и сверка слайса C его не трогает (`isOwnDexMarket`).
 *
 * Объём сеть не публикует: ни за сутки, ни за всё время. Его ведёт служба заявок
 * рядами свечей, и считается он по всем парам монеты (`readOwnDexVolumeUsd`); нет
 * ряда — поле пустое, а не нулевое: ноль означал бы «торгов не было».
 */

import { readPairPrice, readSwapRegistry, type DexReadError, type FetchLike } from "@/lib/trientes-dex";
import { USD_QUOTES } from "@/lib/quote-usd";
import {
  DEX_CANDLES_API,
  DEX_VOLUME_WINDOW_MS,
  dexPairKey,
  parseDexCandles,
  parseDexPairs,
  type DexCandle,
  type DexPair,
} from "@/lib/dex-candles";

/** Адрес сайта: и обмен, и служба заявок стоят за ним же. */
export const DEX_ORIGIN = process.env.PUBLIC_ORIGIN ?? "https://trientes.org";

/** Срок одного запроса к службе заявок обмена: она своя и отвечает за доли секунды. */
export const DEX_TIMEOUT_MS = 8_000;

/** Имя биржи в таблице рынков. Оно же — признак авторства значения. */
export const OWN_DEX_NAME = "Trientes DEX";
/** Сеть, в которой стоит обмен (не сеть монеты). */
export const OWN_DEX_CHAIN = "trientes";
/** Старше этого возраста цена нашего обмена в индекс не идёт. */
export const OWN_DEX_MAX_AGE_MS = 3 * 60 * 60 * 1000;

export function isOwnDexMarket(m: { kind: string; exchangeName: string }): boolean {
  return m.kind.toUpperCase() === "DEX" && m.exchangeName === OWN_DEX_NAME;
}

/**
 * Адрес обмена с уже выбранной парой.
 *
 * Простой `/exchange/` открывает обмен на паре по умолчанию (BTC), и человек,
 * пришедший с карточки Taler, попадает не туда, куда шёл. Адрес экрана обмена
 * — хеш-путь `#/swap/<отдаёте>-<получаете>`, и получать он должен монету
 * карточки: сторона, на которой наша монета стоит в паре, решает порядок.
 */
export function dexTradeUrl(pair: string, symbol: string, origin = DEX_ORIGIN): string {
  const parts = pair.trim().toUpperCase().split("/");
  const coin = symbol.trim().toUpperCase();
  if (parts.length !== 2) return `${origin}/exchange/`;
  const [base, quote] = parts;
  const [from, to] = base === coin ? [quote, base] : [base, quote];
  return `${origin}/exchange/#/swap/${from}-${to}`;
}

/** Часовой ряд одной пары службы; не ответила, ответила не тем — `null`. */
async function readHourly(
  pair: DexPair,
  fetchImpl: FetchLike,
  origin: string,
): Promise<DexCandle[] | null> {
  try {
    // Срок запроса: своего у `fetch` нет, а прогон ходит по всем карточкам — на
    // молчащей службе он встал бы целиком (тот же разбор, что в `coingecko-http`).
    const res = await fetchImpl(`${origin}${DEX_CANDLES_API}/${pair.key}/1h`, {
      signal: AbortSignal.timeout(DEX_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return parseDexCandles(await res.json(), { pair, interval: "1h" })?.candles ?? null;
  } catch {
    return null;
  }
}

/** Пары, у которых служба ведёт ряд; не ответила — `null`, а не «пар нет». */
async function readSeriesPairs(fetchImpl: FetchLike, origin: string): Promise<DexPair[] | null> {
  try {
    const res = await fetchImpl(`${origin}${DEX_CANDLES_API}`, {
      signal: AbortSignal.timeout(DEX_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const pairs = parseDexPairs(await res.json());
    return pairs.length > 0 ? pairs : null;
  } catch {
    return null;
  }
}

/**
 * Цена монеты в долларах на час `time` — закрытие той же свечи стейбловой пары,
 * а нет её — последней до неё (у ряда бывают часы без точек книги). Сделка
 * раньше первой свечи ряда берёт его первую цену: за сутки ряд не начинается
 * позже сделок, но выкинуть сделку из-за края ряда было бы недосчётом.
 */
function usdAt(reference: readonly DexCandle[], time: number): number {
  let price = reference[0].close;
  for (const c of reference) {
    if (c.time > time) break;
    price = c.close;
  }
  return price;
}

/**
 * Объём сделок монеты за сутки в долларах — по всем её парам на обмене.
 *
 * Реестр сети объёма не публикует (слайс AB так и записал — пусто), но ряды,
 * которые рисуют график на `/exchange` и в карточке, ведут сделки клиентов и их
 * объём. Это именно объём сделок клиентов, а не сводный оборот биржи: котировки
 * маркетмейкера, по которым никто не сработал, в него не входят.
 *
 * Пар у монеты много (`GET /exchange-api/candles`: прямые и через посредника), и
 * сделка идёт по той, что выбрал клиент: 1 декабря все четырнадцать покупок TAL
 * прошли через TAL/USDC, TAL/DOGE, TAL/BNB и ZEC/TAL, а ряд TAL/USDT, по которому
 * объём считался прежде, стоял пустым — карточка показывала ноль. Поэтому:
 * - каждая свеча каждой пары монеты переводится в монету (монета — база: объём;
 *   монета — котировка: объём × закрытие), затем в доллары по закрытию того же
 *   часа стейбловой пары рынка карточки (`pair`, монета в ней — база);
 * - у пары со стейбловой котировкой доллар — закрытие самой свечи, без второго
 *   пересчёта.
 *
 * Пара рынка без стейбловой котировки (LTC/BTC), ряд не прочитался, список пар
 * не прочитался — `null`: прежнее число тогда не трогаем. Недосчёт по одной
 * сорвавшейся паре выглядел бы как настоящий объём, а ноль — как «сделок не
 * было»; оба утверждения были бы неправдой.
 */
export async function readOwnDexVolumeUsd(
  pair: string,
  symbol: string,
  fetchImpl: FetchLike,
  now: Date,
  origin = DEX_ORIGIN,
): Promise<number | null> {
  const key = dexPairKey(pair);
  if (!key) return null;
  const coin = symbol.trim().toUpperCase();
  const [base, quote] = key.split("-");
  if (base !== coin || !USD_QUOTES.has(quote)) return null;

  const pairs = await readSeriesPairs(fetchImpl, origin);
  if (!pairs) return null;
  const own = pairs.filter((p) => p.base === coin || p.quote === coin);
  if (!own.some((p) => p.key === key)) return null;

  const reference = await readHourly({ key, base, quote }, fetchImpl, origin);
  if (!reference || reference.length === 0) return null;

  const from = (now.getTime() - DEX_VOLUME_WINDOW_MS) / 1000;
  let usd = 0;
  for (const p of own) {
    const candles = p.key === key ? reference : await readHourly(p, fetchImpl, origin);
    if (!candles) return null;
    for (const c of candles) {
      if (c.time < from || c.volume === 0) continue;
      if (p.base === coin && USD_QUOTES.has(p.quote)) {
        usd += c.volume * c.close;
        continue;
      }
      const coins = p.base === coin ? c.volume : c.volume * c.close;
      usd += coins * usdAt(reference, c.time);
    }
  }
  // Каждое число ряда конечно, но их произведение — не обязательно: «∞ $» в
  // карточке хуже прежнего числа.
  return Number.isFinite(usd) ? usd : null;
}

export type DexMarketFact = {
  pair: string;
  quote: string;
  /**
   * Цена в долларах; `null` — пара есть, а доллара в ней нет. Монета, которой
   * обмен торгует только к BTC или ETH, в карточке всё равно показывается:
   * «этой монетой торгуют у нас» — утверждение само по себе, и цена для него
   * не нужна. Своё же число через второе своё число не пересчитываем (тот же
   * запрет, что в посеве рынков, слайс X).
   */
  priceUsd: number | null;
  spreadPct: number | null;
  markupPct: number | null;
};

export type DexMarketResult =
  | { fact: DexMarketFact; error: null }
  | { fact: null; error: DexReadError };

export type DexMarketCard = { id: string; symbol: string };

/** Пара реестра словами, в той ориентации, в которой она заведена в сети. */
function pairLabel(
  registry: { coins: readonly { ticker: number; symbol: string }[] },
  pair: { base: number; quote: number },
): { label: string; quote: string } | null {
  const base = registry.coins.find((c) => c.ticker === pair.base);
  const quote = registry.coins.find((c) => c.ticker === pair.quote);
  return base && quote ? { label: `${base.symbol}/${quote.symbol}`, quote: quote.symbol } : null;
}

/**
 * Монета на нашем обмене: торгуют ли ею и почём.
 *
 * Цена берётся только из стейбловой котировки — стейбл принимается за доллар,
 * то же допущение, что в `quote-usd.ts`. Нет стейбловой пары — рынок всё равно
 * наш и всё равно настоящий: записываем его без цены, по реестру сети.
 */
export async function readOwnDexMarket(
  card: DexMarketCard,
  fetchImpl: FetchLike = fetch,
): Promise<DexMarketResult> {
  const registry = await readSwapRegistry(fetchImpl);
  if ("error" in registry) return { fact: null, error: registry.error };

  const symbol = card.symbol.trim().toUpperCase();
  const coin = registry.coins.find((c) => c.symbol === symbol && c.open);
  if (!coin) return { fact: null, error: "pair_not_found" };

  const asBase = registry.pairs.filter((p) => p.base === coin.ticker);
  const asQuote = registry.pairs.filter((p) => p.quote === coin.ticker);
  if (asBase.length === 0 && asQuote.length === 0) {
    return { fact: null, error: "pair_not_found" };
  }

  // Котировки пары перечисляет сам реестр; стейбловые пробуем по очереди.
  const quoteSymbols = asBase
    .map((p) => registry.coins.find((c) => c.ticker === p.quote)?.symbol)
    .filter((s): s is string => !!s && USD_QUOTES.has(s));

  let last: DexReadError | null = null;
  for (const quote of quoteSymbols) {
    const price = await readPairPrice(registry, symbol, quote, fetchImpl);
    if ("error" in price) {
      last = price.error;
      continue;
    }
    return {
      error: null,
      fact: {
        pair: price.pair,
        quote: price.quote,
        priceUsd: price.price,
        spreadPct: price.spreadPct,
        markupPct: price.markupPct,
      },
    };
  }
  // Стейбловая пара была, но цена не прочиталась — это сбой, а не «нет цены»:
  // записать такую карточку без цены значило бы стереть прежнюю верную.
  if (last) return { fact: null, error: last };

  const listed = pairLabel(registry, asBase[0] ?? asQuote[0]);
  if (!listed) return { fact: null, error: "registry_unreadable" };
  return {
    error: null,
    fact: { pair: listed.label, quote: listed.quote, priceUsd: null, spreadPct: null, markupPct: null },
  };
}

/* ─── запись ─────────────────────────────────────────────────────────────── */

export type PrismaLike = {
  coinCard: {
    findMany(args: unknown): Promise<DexMarketCard[]>;
  };
  coinCardMarket: {
    findFirst(args: unknown): Promise<{ id: string } | null>;
    create(args: unknown): Promise<unknown>;
    update(args: unknown): Promise<unknown>;
  };
};

export type DexMarketStats = {
  cards: number;
  written: number;
  failed: number;
  errors: Record<string, number>;
};

/**
 * Прогон по карточкам: у кого символ есть в реестре обмена — у того появляется
 * (или обновляется) строка рынка. Сбой чтения не стирает прежнюю цену, но и не
 * продлевает ей жизнь: индекс сам перестанет её брать через `OWN_DEX_MAX_AGE_MS`.
 */
export async function syncOwnDexMarkets(args: {
  prisma: PrismaLike;
  fetchImpl?: FetchLike;
  cardId?: string;
  now?: Date;
}): Promise<DexMarketStats> {
  const { prisma, cardId } = args;
  const fetchImpl = args.fetchImpl ?? fetch;
  const now = args.now ?? new Date();
  const stats: DexMarketStats = { cards: 0, written: 0, failed: 0, errors: {} };

  const cards = await prisma.coinCard.findMany({
    where: cardId ? { id: cardId } : { status: "APPROVED" },
    select: { id: true, symbol: true },
    take: 500,
  });

  for (const card of cards) {
    const res = await readOwnDexMarket(card, fetchImpl);
    if (res.error) {
      // Нет пары — это не сбой карточки, а норма: таких карточек большинство.
      if (res.error !== "pair_not_found") {
        stats.failed++;
        stats.errors[res.error] = (stats.errors[res.error] ?? 0) + 1;
      }
      continue;
    }
    stats.cards++;
    const volumeUsd24h = await readOwnDexVolumeUsd(res.fact.pair, card.symbol, fetchImpl, now);
    const existing = await prisma.coinCardMarket.findFirst({
      where: { cardId: card.id, kind: "DEX", exchangeName: OWN_DEX_NAME },
      select: { id: true },
    });
    const data = {
      pair: res.fact.pair,
      nativeSymbol: res.fact.pair,
      quote: res.fact.quote,
      chain: OWN_DEX_CHAIN,
      priceUsd: res.fact.priceUsd,
      // Адрес пишем каждый прогон: пара монеты на обмене может смениться, а
      // ссылка на чужую пару хуже, чем ссылка на обмен вообще.
      tradeUrl: dexTradeUrl(res.fact.pair, card.symbol),
      change24h: null,
      isOutlier: false,
      confirmedAt: now,
      checkedAt: now,
      checkError: null,
    };
    // Объём — отдельный факт и отдельное чтение: сорвалось оно — остаётся
    // прежнее число, а не ноль и не пустота.
    const withVolume = volumeUsd24h == null ? data : { ...data, volumeUsd24h };
    if (existing) {
      await prisma.coinCardMarket.update({ where: { id: existing.id }, data: withVolume });
    } else {
      await prisma.coinCardMarket.create({
        data: {
          cardId: card.id,
          kind: "DEX",
          exchangeId: null,
          exchangeName: OWN_DEX_NAME,
          volumeUsd24h,
          claimedAt: now,
          ...withVolume,
        },
      });
    }
    stats.written++;
  }
  return stats;
}
