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
 * Объём сеть не публикует вовсе, но ряд сделок ведёт служба заявок — и ведёт по
 * каждой паре. Поэтому объём строки рынка **совокупный**: сумма по всем парам
 * монеты на обмене (`coin-card-dex-volume.ts`), а разбивка по парам лежит
 * строками `CoinCardDexVolume` и видна под таблицей рынков. Тот же смысл у
 * строки биржи в «Топ бирж» с слайса AD: объём биржи — сумма по её парам, пара
 * в строке — представитель.
 *
 * Слайс FS добавил к этой сумме **переносы монеты между её сетями** (TAL ↔
 * tTAL, `dex-transfers.ts`): для человека это обмен — он отдал TAL и получил
 * TAL, — а в парах его нет вовсе, потому что это расчёт заявки, а не сделка в
 * книге. Доллар переносов приходит от службы готовым, и у числа остаётся один
 * автор. Касается только монеты из `CROSS_TRANSFER_TICKERS`; у остальных объём
 * ровно тот же, что был.
 */

import {
  readPairPrice,
  readSwapRegistry,
  tickerOpen,
  type DexReadError,
  type DexRegistry,
  type FetchLike,
} from "@/lib/trientes-dex";
import { USD_QUOTES } from "@/lib/quote-usd";
import {
  dexVolumeUsd,
  newDexVolumeCache,
  readCoinDexVolume,
  type DexCoinVolume,
  type DexVolumeCache,
} from "@/lib/coin-card-dex-volume";
import { countActive } from "@/lib/dex-pair-activity";
import { hasCrossTransfers, readCoinTransfers } from "@/lib/dex-transfers";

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

/**
 * Два выключателя обмена, по которым цена монеты перестаёт быть ценой: закрыт
 * сам актив (тикер) или закрыта монета в её сети. Оба стирают цену строки —
 * купить настоящую монету нельзя ни при том, ни при другом, — и оба это
 * состояние обмена, а не сбой нашего чтения.
 */
export const CLOSED_CODES = ["asset_closed", "coin_closed"] as const;
export type ClosedCode = (typeof CLOSED_CODES)[number];

export function isClosedCode(code: DexReadError): code is ClosedCode {
  return (CLOSED_CODES as readonly string[]).includes(code);
}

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
  /**
   * Уже прочитанный реестр. Он один на весь обмен, и читать его на каждую
   * карточку — девять одинаковых чтений за прогон вместо одного (живой замер
   * 4 декабря: 45 вызовов узла вместо пяти). Не передан — читаем сами.
   */
  known?: DexRegistry,
): Promise<DexMarketResult> {
  const registry = known ?? (await readSwapRegistry(fetchImpl));
  if ("error" in registry) return { fact: null, error: registry.error };

  const symbol = card.symbol.trim().toUpperCase();
  const listed = registry.coins.find((c) => c.symbol === symbol);
  if (!listed) return { fact: null, error: "pair_not_found" };
  // Монета есть, но обмен её выключил — свой код: цену по ней больше никто не
  // подтверждает, и молчать об этом нельзя. Выключателей два, и спрашиваем их
  // в порядке силы: закрытый тикер значит «актив не торгуют вовсе», закрытая
  // монета — «торгуют, но не её» (разбор `asset_closed` в `trientes-dex.ts`).
  if (!tickerOpen(registry, listed)) return { fact: null, error: "asset_closed" };
  if (!listed.open) return { fact: null, error: "coin_closed" };
  const coin = listed;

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

  const noPrice = pairLabel(registry, asBase[0] ?? asQuote[0]);
  if (!noPrice) return { fact: null, error: "registry_unreadable" };
  return {
    error: null,
    fact: { pair: noPrice.label, quote: noPrice.quote, priceUsd: null, spreadPct: null, markupPct: null },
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
  coinCardDexVolume: {
    deleteMany(args: unknown): Promise<{ count: number }>;
    upsert(args: unknown): Promise<unknown>;
  };
};

export type DexMarketStats = {
  cards: number;
  written: number;
  failed: number;
  /**
   * Монет, по которым обмен закрыл торговлю. Не `failed`: это ответ обмена, а
   * не сбой чтения (тот же разбор, что `unsupported` у выпуска в слайсе Y), —
   * но и не тишина: закрытая монета остаётся в карточке с пометкой и без цены.
   */
  closed: number;
  errors: Record<string, number>;
  /** Пар записано разбивкой, из них с сделками за сутки. */
  volumePairs: number;
  volumeTraded: number;
  /** Пар сорвалось и пар не спрошено по бюджету прогона — молчать о них нельзя. */
  volumeFailed: number;
  volumeSkipped: number;
  /** Запросов ряда ушло к службе и сколько пар карты считаются активными. */
  volumeReads: number;
  volumeActive: number;
  /**
   * Переносы монеты между её сетями, вошедшие в объём: сумма в монете, их
   * доллар и число карточек, у которых они учтены. Молчать о них нельзя — иначе
   * по логу не отличить «переносов не было» от «ряд переносов не прочитался».
   */
  transferCoin: number;
  transferUsd: number;
  transferCards: number;
  /** Карточек, у которых переносы положены, а ряд не прочитался. */
  transferFailed: number;
};

/**
 * Разбивка объёма по парам в базу: строка на каждую пару монеты, включая пары
 * без сделок. Пишется только после полного обхода (`complete`) — половина
 * разбивки с суммой под ней читалась бы как вся.
 */
async function writeDexVolumes(args: {
  prisma: PrismaLike;
  cardId: string;
  volume: DexCoinVolume;
  priceUsd: number | null;
}): Promise<void> {
  const { prisma, cardId, volume, priceUsd } = args;
  for (const p of volume.pairs) {
    const data = {
      side: p.side,
      counter: p.counter,
      via: p.via,
      coinVolume: p.coinVolume,
      volumeUsd: dexVolumeUsd(p.coinVolume, priceUsd),
      // Штамп — время чтения **этой** пары, а не прогона: молчащая пара взята
      // из карты получасовой давности, и выдать её за свежее чтение значило бы
      // соврать о свежести ровно там, где человек её и смотрит.
      readAt: new Date(p.readAt),
    };
    await prisma.coinCardDexVolume.upsert({
      where: { cardId_pair: { cardId, pair: p.pair } },
      update: data,
      create: { cardId, pair: p.pair, ...data },
    });
  }
  // Пара ушла с обмена — её строка уходит с карточки: иначе на витрине остался
  // бы объём пары, которой больше нет.
  await prisma.coinCardDexVolume.deleteMany({
    where: { cardId, pair: { notIn: volume.pairs.map((p) => p.pair) } },
  });
}

/**
 * Торговля монетой на обмене закрыта: строка рынка остаётся, цена уходит.
 *
 * Цену не сохраняем намеренно. Обмен **ответил** и сказал «этой монетой не
 * торгуем» — значит рынка сейчас нет, и держать по нему число значило бы
 * выдавать вчерашнюю котировку за живую; сохранять цену правило слайса C
 * разрешает только при `exchange_unreachable`, когда мы не знаем ответа вовсе.
 * `checkedAt` при этом ставим: проверка состоялась, ответ получен, — а видно
 * беду по `checkError` (его читает и карточка, и ночной отчёт).
 */
async function markOwnDexClosed(args: {
  prisma: PrismaLike;
  cardId: string;
  now: Date;
  /** Какой выключатель обмена сработал: `coin_closed` или `asset_closed`. */
  code: ClosedCode;
}): Promise<void> {
  const { prisma, cardId, now, code } = args;
  const existing = await prisma.coinCardMarket.findFirst({
    where: { cardId, kind: "DEX", exchangeName: OWN_DEX_NAME },
    select: { id: true },
  });
  if (!existing) return;
  await prisma.coinCardMarket.update({
    where: { id: existing.id },
    data: {
      priceUsd: null,
      volumeUsd24h: null,
      // Подсказка о переносах уходит вместе с числом, которое она объясняла:
      // «вкл. переносы» под пустым объёмом не значит ничего.
      transferCoin24h: null,
      change24h: null,
      isOutlier: false,
      confirmedAt: null,
      checkedAt: now,
      checkError: code,
    },
  });
}

/**
 * Обмен отказался назвать цену: строка остаётся с прежним числом, но без подтверждения.
 *
 * Цену держим намеренно — в отличие от `coin_closed`, здесь обмен монету не снимал, и
 * «котировки сейчас нет» вчерашнее число не отменяет; а вот подтверждением оно больше не
 * является, иначе карточка показывала бы «ПОДТВЕРЖДЕНО» под числом, которого никто не
 * подтверждал одиннадцать часов (живой случай 23.12.2026, `Trientes DEX BTC/USDT`).
 */
async function markOwnDexUnquoted(args: {
  prisma: PrismaLike;
  cardId: string;
  now: Date;
}): Promise<void> {
  const { prisma, cardId, now } = args;
  const existing = await prisma.coinCardMarket.findFirst({
    where: { cardId, kind: "DEX", exchangeName: OWN_DEX_NAME },
    select: { id: true },
  });
  if (!existing) return;
  await prisma.coinCardMarket.update({
    where: { id: existing.id },
    data: { confirmedAt: null, checkedAt: now, checkError: "quote_refused" },
  });
}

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
  /** Кэш пар на прогон; пауза и бюджет — для тестов. */
  cache?: DexVolumeCache;
  paceMs?: number;
  maxReads?: number;
}): Promise<DexMarketStats> {
  const { prisma, cardId } = args;
  const fetchImpl = args.fetchImpl ?? fetch;
  const now = args.now ?? new Date();
  const cache = args.cache ?? newDexVolumeCache();
  const stats: DexMarketStats = {
    cards: 0,
    written: 0,
    failed: 0,
    closed: 0,
    errors: {},
    volumePairs: 0,
    volumeTraded: 0,
    volumeFailed: 0,
    volumeSkipped: 0,
    volumeReads: 0,
    volumeActive: 0,
    transferCoin: 0,
    transferUsd: 0,
    transferCards: 0,
    transferFailed: 0,
  };

  const cards = await prisma.coinCard.findMany({
    where: cardId ? { id: cardId } : { status: "APPROVED" },
    select: { id: true, symbol: true },
    take: 500,
  });

  // Реестр обмена — один на все карточки: он описывает сам обмен, а не монету.
  const registry = await readSwapRegistry(fetchImpl);
  if ("error" in registry) {
    stats.failed = cards.length;
    stats.errors[registry.error] = cards.length;
    return stats;
  }

  for (const card of cards) {
    const res = await readOwnDexMarket(card, fetchImpl, registry);
    if (res.error) {
      // Обмен закрыл торговлю монетой: цену по ней больше никто не
      // подтверждает, поэтому строка остаётся с пометкой и **без цены**. Это
      // исчезнувший рынок, а не недоступная биржа, — то же решение, которым
      // сверка слайса C сохраняет цену только при `exchange_unreachable`.
      if (isClosedCode(res.error)) {
        stats.closed++;
        stats.errors[res.error] = (stats.errors[res.error] ?? 0) + 1;
        await markOwnDexClosed({ prisma, cardId: card.id, now, code: res.error });
        continue;
      }
      // Обмен ответил «котировать не буду»: пара на месте, но цены сейчас нет.
      // От `coin_closed` это отличается смыслом — монету не сняли, — поэтому цена
      // и объём остаются, а подтверждение уходит: его не было. Штамп проверки
      // ставим, иначе ночной отчёт вечно видит «ветхую строку» там, где ответ
      // получен (та же болезнь, что мерила табло временем записи снимка — BO).
      if (res.error === "quote_refused") {
        stats.errors[res.error] = (stats.errors[res.error] ?? 0) + 1;
        await markOwnDexUnquoted({ prisma, cardId: card.id, now });
        continue;
      }
      // Нет пары — это не сбой карточки, а норма: таких карточек большинство.
      if (res.error !== "pair_not_found") {
        stats.failed++;
        stats.errors[res.error] = (stats.errors[res.error] ?? 0) + 1;
      }
      continue;
    }
    stats.cards++;
    // Объём — по всем парам монеты на обмене, а не по той одной, что дала цену:
    // живое чтение 2 декабря нашло сделки у `TAL/DOT` и `TRI/TAL` при нулевом
    // `TAL/USDT`, и карточка говорила «объёма нет» при живых сделках.
    const volume = await readCoinDexVolume({
      symbol: card.symbol,
      cache,
      fetchImpl,
      origin: DEX_ORIGIN,
      now,
      paceMs: args.paceMs,
      maxReads: args.maxReads,
    });
    stats.volumeFailed += volume.failed;
    stats.volumeSkipped += volume.skipped;
    // Неполный обход прежние числа не трогает: заниженная сумма хуже вчерашней
    // верной (то же правило, что у цены в слайсе AB).
    const pairsUsd = volume.complete ? dexVolumeUsd(volume.coinVolume, res.fact.priceUsd) : null;
    // Переносы монеты между её сетями (TAL ↔ tTAL) — обмен, которого нет ни в
    // одной паре: в свечах его не видно вовсе. Спрашиваем их у той монеты, у
    // которой они бывают, и только когда есть к чему прибавлять — объём пар в
    // долларах. Его нет (обход неполон или у монеты нет стейбловой пары) —
    // переносы не читаем: число, собранное из одного слагаемого, выдавало бы
    // часть за целое.
    const wantsTransfers = pairsUsd != null && hasCrossTransfers(card.symbol);
    const transfers = wantsTransfers
      ? await readCoinTransfers({ symbol: card.symbol, fetchImpl, origin: DEX_ORIGIN, now })
      : null;
    if (wantsTransfers) {
      if (transfers) {
        stats.transferCards++;
        stats.transferCoin += transfers.coin;
        stats.transferUsd += transfers.usd;
      } else {
        // Ряд переносов не прочитался: объём остаётся без них и без подсказки,
        // но в логе это видно числом, а не тишиной.
        stats.transferFailed++;
      }
    }
    const volumeUsd24h = pairsUsd == null ? null : pairsUsd + (transfers?.usd ?? 0);
    // Подсказка — только когда переносы были и учтены. Ноль переносов тоже
    // проверенное утверждение, но говорить о нём у числа нечего.
    const transferCoin24h = transfers && transfers.coin > 0 ? transfers.coin : null;
    if (volume.complete) {
      stats.volumePairs += volume.pairs.length;
      stats.volumeTraded += volume.traded;
      await writeDexVolumes({ prisma, cardId: card.id, volume, priceUsd: res.fact.priceUsd });
    }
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
    // прежнее число, а не ноль и не пустота. Подсказка о переносах пишется тем
    // же разом: число и его объяснение обязаны быть из одного прогона.
    const withVolume =
      volumeUsd24h == null ? data : { ...data, volumeUsd24h, transferCoin24h };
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
  stats.volumeReads = cache.reads;
  stats.volumeActive = countActive(cache.store);
  return stats;
}
