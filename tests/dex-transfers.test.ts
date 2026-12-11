import { describe, expect, it } from "vitest";
import {
  fullHoursWindow,
  hasCrossTransfers,
  parseDexTransfers,
  readCoinTransfers,
  transfersInWindow,
} from "../src/lib/dex-transfers";
import { formatCoinAmount } from "../src/lib/format";
import type { FetchLike } from "../src/lib/trientes-dex";

/** Полдень с половиной: текущий час — 12:00, окно — [пред. день 12:00, 12:00). */
const NOW = new Date("2026-12-11T12:30:00.000Z");
const HOUR = 3_600_000;
const hourStart = Math.floor(NOW.getTime() / HOUR) * HOUR;
/** Начало часа, отстоящего от текущего на `hoursAgo`, в секундах. */
const at = (hoursAgo: number) => Math.floor((hourStart - hoursAgo * HOUR) / 1000);

type Row = { t: number; count: number; amount: number; usd: number | null };

const body = (rows: Row[], asOfMs: number = hourStart + 29 * 60_000) => ({
  source: "trientes",
  ticker: "TAL",
  interval: "1h",
  fetchedAt: NOW.getTime(),
  asOf: { block: 935_670, time: asOfMs },
  ageS: 13,
  rows,
});

const row = (hoursAgo: number, amount: number, usd: number | null, count = 1): Row => ({
  t: at(hoursAgo),
  count,
  amount,
  usd,
});

describe("hasCrossTransfers", () => {
  it("переносы между сетями есть у TAL и ни у кого больше", () => {
    expect(hasCrossTransfers("TAL")).toBe(true);
    expect(hasCrossTransfers("tal")).toBe(true);
    expect(hasCrossTransfers("ETH")).toBe(false);
    expect(hasCrossTransfers("BTC")).toBe(false);
  });
});

describe("fullHoursWindow", () => {
  it("окно кончается началом текущего часа, а не текущим мгновением", () => {
    const w = fullHoursWindow(NOW);
    expect(w.toSec).toBe(Math.floor(hourStart / 1000));
    expect(w.fromSec).toBe(Math.floor((hourStart - 24 * HOUR) / 1000));
  });
});

describe("parseDexTransfers", () => {
  it("разбирает живую форму ответа службы", () => {
    const parsed = parseDexTransfers(body([row(3, 7967.67, 95_612.04, 2)]), { ticker: "TAL" });
    expect(parsed?.ticker).toBe("TAL");
    expect(parsed?.asOfTime).toBe(hourStart + 29 * 60_000);
    expect(parsed?.rows).toEqual([{ t: at(3), count: 2, amount: 7967.67, usd: 95_612.04 }]);
  });

  it("час без цены остаётся в ряду с пустым долларом", () => {
    const parsed = parseDexTransfers(body([row(2, 1, null)]), { ticker: "TAL" });
    expect(parsed?.rows[0].usd).toBeNull();
  });

  // Отсутствующий `usd` и `usd: null` означают одно: цены у этого часа нет.
  it("отсутствующее поле цены читается как её отсутствие", () => {
    const raw = body([{ t: at(2), count: 1, amount: 5 } as unknown as Row]);
    expect(parseDexTransfers(raw, { ticker: "TAL" })?.rows[0].usd).toBeNull();
  });

  it("чужой тикер, чужой шаг и чужой источник — не наш ряд", () => {
    expect(parseDexTransfers({ ...body([]), ticker: "ETH" }, { ticker: "TAL" })).toBeNull();
    expect(parseDexTransfers({ ...body([]), interval: "1d" }, { ticker: "TAL" })).toBeNull();
    expect(parseDexTransfers({ ...body([]), source: "other" }, { ticker: "TAL" })).toBeNull();
  });

  // Кривой ряд — повод отказаться целиком, а не сложить разобравшееся: объём
  // тогда остаётся без переносов, и это честнее половины суммы.
  it("кривая строка отменяет ряд целиком", () => {
    expect(parseDexTransfers(body([{ t: 0, count: 1, amount: 1, usd: 1 }]), { ticker: "TAL" })).toBeNull();
    expect(
      parseDexTransfers(body([{ t: at(1), count: 0, amount: 1, usd: 1 }]), { ticker: "TAL" }),
    ).toBeNull();
    expect(
      parseDexTransfers(body([{ t: at(1), count: 1, amount: -1, usd: 1 }]), { ticker: "TAL" }),
    ).toBeNull();
    expect(
      parseDexTransfers(
        body([{ t: at(1), count: 1, amount: 1, usd: "95612" as unknown as number }]),
        { ticker: "TAL" },
      ),
    ).toBeNull();
    // Ряд обязан идти по возрастанию: иначе окно считается по неизвестному порядку.
    expect(parseDexTransfers(body([row(1, 1, 1), row(3, 1, 1)]), { ticker: "TAL" })).toBeNull();
    expect(parseDexTransfers({ source: "trientes", ticker: "TAL", interval: "1h" }, { ticker: "TAL" })).toBeNull();
  });
});

describe("transfersInWindow", () => {
  // Пункт 1 раздела 5 задания: доллары строк окна складываются как есть.
  it("складывает доллары и монеты строк окна", () => {
    const parsed = parseDexTransfers(body([row(5, 40, 50.25, 2), row(2, 10.5, 0.75)]), {
      ticker: "TAL",
    })!;
    expect(transfersInWindow(parsed, NOW)).toEqual({ coin: 50.5, usd: 51, count: 3 });
  });

  // Пункт 2: идущий час не входит, ровно сутки назад — входит, раньше — нет.
  it("окно — 24 последних полных часа", () => {
    const parsed = parseDexTransfers(
      body([row(25, 1000, 1000), row(24, 7, 7), row(1, 3, 3), row(0, 500, 500)]),
      { ticker: "TAL" },
    )!;
    expect(transfersInWindow(parsed, NOW)).toEqual({ coin: 10, usd: 10, count: 2 });
  });

  // Пункт 3: ряд, не дотянувший до начала текущего часа, считать нельзя — его
  // последний полный час ещё не учтён, и сумма вышла бы заниженной.
  it("ряд, не дотянувший до начала текущего часа, вклада не даёт", () => {
    const parsed = parseDexTransfers(body([row(2, 5, 5)], hourStart - 60_000), { ticker: "TAL" })!;
    expect(transfersInWindow(parsed, NOW)).toBeNull();
    const noAsOf = parseDexTransfers(
      { source: "trientes", ticker: "TAL", interval: "1h", rows: [row(2, 5, 5)] },
      { ticker: "TAL" },
    )!;
    expect(transfersInWindow(noAsOf, NOW)).toBeNull();
  });

  it("час окна без цены отменяет весь вклад, а не свою часть", () => {
    const parsed = parseDexTransfers(body([row(5, 40, 50.25), row(2, 10, null)]), { ticker: "TAL" })!;
    expect(transfersInWindow(parsed, NOW)).toBeNull();
  });

  // Пункт 4: строк в окне нет — переносов не было. Это проверенный ноль, а не
  // «не знаю»: отличать их обязан и прогон, и подсказка на витрине.
  it("пустое окно — проверенный ноль, а не отсутствие ответа", () => {
    const parsed = parseDexTransfers(body([row(30, 100, 100)]), { ticker: "TAL" })!;
    expect(transfersInWindow(parsed, NOW)).toEqual({ coin: 0, usd: 0, count: 0 });
  });

  it("час без цены вне окна вклада не трогает", () => {
    const parsed = parseDexTransfers(body([row(30, 1, null), row(2, 8, 9)]), { ticker: "TAL" })!;
    expect(transfersInWindow(parsed, NOW)).toEqual({ coin: 8, usd: 9, count: 1 });
  });
});

describe("readCoinTransfers", () => {
  const ok = (payload: unknown, status = 200): FetchLike =>
    async () => new Response(JSON.stringify(payload), { status });

  it("спрашивает ряд тикера и отдаёт вклад окна", async () => {
    const seen: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      seen.push(String(url));
      return new Response(JSON.stringify(body([row(3, 7967.67, 95_612.04)])), { status: 200 });
    };
    const got = await readCoinTransfers({
      symbol: "tal",
      fetchImpl,
      origin: "https://trientes.org",
      now: NOW,
    });
    expect(seen).toEqual(["https://trientes.org/exchange-api/transfers/TAL/1h"]);
    expect(got).toEqual({ coin: 7967.67, usd: 95_612.04, count: 1 });
  });

  // Пункт 3: 503 (ряд догоняет индекс), 404 (тикера нет) и не та форма — всё
  // это «переносов нет вовсе», а не ноль.
  it("любой отказ службы — отсутствие вклада, а не ноль", async () => {
    for (const status of [404, 500, 502, 503]) {
      expect(
        await readCoinTransfers({
          symbol: "TAL",
          fetchImpl: ok({ error: "transfers_unavailable" }, status),
          origin: "https://trientes.org",
          now: NOW,
        }),
      ).toBeNull();
    }
    expect(
      await readCoinTransfers({
        symbol: "TAL",
        fetchImpl: ok({ source: "other" }),
        origin: "https://trientes.org",
        now: NOW,
      }),
    ).toBeNull();
    const dead: FetchLike = async () => {
      throw new Error("ECONNREFUSED");
    };
    expect(
      await readCoinTransfers({
        symbol: "TAL",
        fetchImpl: dead,
        origin: "https://trientes.org",
        now: NOW,
      }),
    ).toBeNull();
    const notJson: FetchLike = async () => new Response("<html>", { status: 200 });
    expect(
      await readCoinTransfers({
        symbol: "TAL",
        fetchImpl: notJson,
        origin: "https://trientes.org",
        now: NOW,
      }),
    ).toBeNull();
  });
});

describe("formatCoinAmount", () => {
  it("два знака разделителями языка страницы", () => {
    expect(formatCoinAmount(7967.67, "en")).toBe("7,967.67");
    // По-русски разряды разделяет неразрывный пробел — тот самый, что ставит
    // платформа: своей таблицы разделителей не держим (разбор BN о поясах).
    expect(formatCoinAmount(7967.67, "ru")).toBe("7\u00a0967,67");
    expect(formatCoinAmount(0.5, "en")).toBe("0.50");
  });

  // Округлённый до нуля ноль читался бы как «переносов не было», а они были.
  it("меньше копейки — «< 0,01», а не ноль", () => {
    expect(formatCoinAmount(0.004, "en")).toBe("< 0.01");
    expect(formatCoinAmount(0.004, "ru")).toBe("< 0,01");
    expect(formatCoinAmount(0, "en")).toBe("0.00");
  });
});
