/**
 * Прогон подробностей бирж у CoinGecko.
 *
 * Смысл прогона — снять дозаказ с платной службы. Числа биржи, заведённой
 * CoinGecko (410 строк каталога из 542), читает сама CoinGecko: месячного
 * запаса у неё нет, ограничена только частота. Платный запас CoinPaprika
 * остаётся 131 бирже, которых CoinGecko не знает.
 *
 * Опознание — **по ключу, а не по похожести** (правило CJ): у строки с
 * `source: "cg"` идентификатор и есть ключ службы, дословно. Угадывать по имени
 * здесь нечего и незачем.
 */

import { fetchCgExchangeDetail, type CgExchangeDetail } from "@/lib/coingecko-exchange-detail";
import { CgHttpError } from "@/lib/coingecko-http";

/** Биржа каталога в том виде, в каком её читает порядок обхода. */
export type ExchangeToRead = { id: string; detailsFetchedAt: Date | null };

export type CgDetailStats = {
  /** Сколько бирж спросили у службы. */
  read: number;
  /** Сколько строк обновили. */
  written: number;
  /** Сколько раз служба молчала или ответила не своей формой. */
  failed: number;
  /** Служба ответила «такой биржи нет»: приговор каталога, а не сбой связи. */
  unknown: number;
  marketsUpserted: number;
  /** Сколько бирж осталось неспрошенными: потолок прогона назван вслух. */
  skipped: number;
};

/**
 * Кого спросить в этот прогон: не спрошенных, затем по давности **своего**
 * штампа.
 *
 * Своё поле, а не `fetchedAt`, и это нашлось живым прогоном. `fetchedAt` ведёт
 * список бирж — он обновляет топ-250 каждые полчаса, — поэтому порядок по нему
 * ставил бы самые читаемые биржи в конец навсегда. А порядок «сперва те, у кого
 * чисел нет» зацикливался на другом конце: о числах части бирж служба молчит
 * вовсе (у `aerodrome-base` и десятка других `pairs` приходит нулём), и такие
 * строки оставались бы пустыми вечно, съедая бюджет каждого прогона.
 *
 * Штамп ставится в **любом** исходе — числа, пустота, «я её не знаю», — поэтому
 * круг получается ровный, и каждая биржа спрашивается раз в круг.
 */
export function pickExchangesToRead(rows: readonly ExchangeToRead[], budget: number): string[] {
  if (budget <= 0) return [];
  const at = (r: ExchangeToRead) => r.detailsFetchedAt?.getTime() ?? 0;
  return [...rows]
    .sort((a, b) => at(a) - at(b))
    .slice(0, budget)
    .map((r) => r.id);
}

type PrismaLike = {
  exchange: {
    findMany(args: unknown): Promise<ExchangeToRead[]>;
    update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<unknown>;
  };
  exchangeMarket: {
    upsert(args: {
      where: { id: string };
      update: Record<string, unknown>;
      create: Record<string, unknown>;
    }): Promise<unknown>;
  };
};

export async function syncCgExchangeDetails(args: {
  prisma: PrismaLike;
  fetchDetail?: (id: string) => Promise<CgExchangeDetail | null>;
  budget: number;
  now?: Date;
}): Promise<CgDetailStats> {
  const fetchDetail = args.fetchDetail ?? fetchCgExchangeDetail;
  const now = args.now ?? new Date();
  const stats: CgDetailStats = { read: 0, written: 0, failed: 0, unknown: 0, marketsUpserted: 0, skipped: 0 };

  const rows = await args.prisma.exchange.findMany({
    where: { source: "cg" },
    select: { id: true, detailsFetchedAt: true },
  });
  const ids = pickExchangesToRead(rows, args.budget);
  stats.skipped = Math.max(0, rows.length - ids.length);
  if (ids.length === 0) return stats;

  for (const id of ids) {
    stats.read++;
    let detail: CgExchangeDetail | null = null;
    let unknown = false;
    try {
      detail = await fetchDetail(id);
    } catch (err) {
      // 404 — **приговор каталога, а не сбой связи** (прецедент BJ с монетой,
      // которой нет): служба эту биржу больше не знает. 47 строк каталога из 410
      // именно такие — живая сверка 2 декабря. Числа им не трогаем, но штамп
      // выборки ставим, иначе они вечно стоят в голове очереди (по давности) и
      // съедают весь бюджет прогона: первые пять выбранных оказались мертвецами.
      unknown = err instanceof CgHttpError && err.status === 404;
      detail = null;
    }
    if (unknown) {
      stats.unknown++;
      try {
        await args.prisma.exchange.update({ where: { id }, data: { detailsFetchedAt: now } });
      } catch {
        // Строка могла исчезнуть — это не беда прогона.
      }
      continue;
    }
    // Служба молчит — числа не трогаем (прежние лучше пустых), но штамп ставим:
    // мы её спросили, и в голове очереди ей стоять незачем.
    if (!detail) {
      stats.failed++;
      try {
        await args.prisma.exchange.update({ where: { id }, data: { detailsFetchedAt: now } });
      } catch {
        // см. выше
      }
      continue;
    }

    const data: Record<string, unknown> = { detailsFetchedAt: now };
    if (detail.pairsCount !== null) data.pairsCount = detail.pairsCount;
    if (detail.currencies !== null) data.currencies = detail.currencies;

    for (const m of detail.markets) {
      const rowId = `${id}:${m.baseSymbol}:${m.quoteSymbol}:spot`;
      const common = {
        pair: m.pair,
        baseSymbol: m.baseSymbol,
        quoteSymbol: m.quoteSymbol,
        category: "spot",
        priceUsd: m.priceUsd,
        volumeUsd24h: m.volumeUsd24h,
        outlier: m.outlier,
        marketUrl: m.marketUrl,
        lastTradedAt: m.lastTradedAt,
        lastSeenAt: now,
      };
      try {
        await args.prisma.exchangeMarket.upsert({
          where: { id: rowId },
          update: common,
          create: { id: rowId, exchangeId: id, firstSeenAt: now, ...common },
        });
        stats.marketsUpserted++;
      } catch {
        // Строка биржи могла исчезнуть между выборкой и записью.
      }
    }
    // Штамп рынков ставим только когда рынки и правда пришли: пустой ответ
    // прежние пары не стирает и свежесть таблицы не обещает.
    if (detail.markets.length > 0) data.marketsFetchedAt = now;

    try {
      await args.prisma.exchange.update({ where: { id }, data });
      stats.written++;
    } catch {
      stats.failed++;
    }
  }

  return stats;
}
