import { describe, it, expect } from "vitest";
import {
  parseTalerSummary,
  parseTalerSeries,
  formatPlanck,
  isSummaryStale,
  takeSeriesWindow,
  talerTotals,
  serializeTotals,
  parseTotals,
  TALER_HOUR_WINDOW,
  TALER_RECENT_DAYS,
} from "@/lib/taler-network";
import { talerServerData } from "@/lib/taler-network-read";

/** Живой ответ службы 13.12.2026, обрезанный до полей, которые мы читаем. */
const SUMMARY = {
  chain: "taler",
  genesis: "0xb029",
  symbol: "TAL",
  decimals: 12,
  updatedAt: 1797192243309,
  head: { block: 14472560, time: 1797192222001 },
  coverage: { fromBlock: 1, fromTime: 1709842326000, toBlock: 14472542, toTime: 1797192114000, gaps: 0, complete: true },
  last24h: { transfers: 12, amount: "918751481482", txs: 12, ours: { transfers: 0, amount: "0" } },
  check: "ok",
};

const SERIES = {
  interval: "1d",
  rows: [
    [1796947200, 51, "70119119430617527", 144, 13, "34486233364689743"],
    [1797033600, 22, "2501797191445816", 58, 5, "2500014635471081"],
  ],
};

describe("summary: строгая форма", () => {
  it("читает живой ответ", () => {
    const s = parseTalerSummary(SUMMARY);
    expect(s).not.toBeNull();
    expect(s?.decimals).toBe(12);
    expect(s?.coverage.complete).toBe(true);
    expect(s?.last24h?.transfers).toBe(12);
    expect(s?.last24h?.amount).toBe(BigInt(918751481482));
    expect(s?.last24h?.ours.amount).toBe(BigInt(0));
  });

  it("чужая сеть, тикер и знаки — отказ", () => {
    expect(parseTalerSummary({ ...SUMMARY, chain: "polkadot" })).toBeNull();
    expect(parseTalerSummary({ ...SUMMARY, symbol: "DOT" })).toBeNull();
    expect(parseTalerSummary({ ...SUMMARY, decimals: 10 })).toBeNull();
  });

  it("check ≠ ok — отказ (числам не верит сама служба)", () => {
    expect(parseTalerSummary({ ...SUMMARY, check: "mismatch" })).toBeNull();
    expect(parseTalerSummary({ ...SUMMARY, check: "stale" })).toBeNull();
  });

  it("last24h: null — законно, строки не будет, график будет", () => {
    const s = parseTalerSummary({ ...SUMMARY, last24h: null });
    expect(s).not.toBeNull();
    expect(s?.last24h).toBeNull();
  });

  it("сумма не из одних цифр и дробные числа переводов — отказ", () => {
    expect(parseTalerSummary({ ...SUMMARY, last24h: { ...SUMMARY.last24h, amount: "9187.5" } })).toBeNull();
    expect(parseTalerSummary({ ...SUMMARY, last24h: { ...SUMMARY.last24h, amount: 918751481482 } })).toBeNull();
    expect(parseTalerSummary({ ...SUMMARY, last24h: { ...SUMMARY.last24h, transfers: 1.5 } })).toBeNull();
    expect(parseTalerSummary({ ...SUMMARY, last24h: { ...SUMMARY.last24h, transfers: -1 } })).toBeNull();
  });

  it("txs бывает null, updatedAt обязан быть целым", () => {
    expect(parseTalerSummary({ ...SUMMARY, last24h: { ...SUMMARY.last24h, txs: null } })?.last24h?.txs).toBeNull();
    expect(parseTalerSummary({ ...SUMMARY, updatedAt: "сейчас" })).toBeNull();
  });

  it("ответ не той формы (ошибка службы под кодом 200) — отказ", () => {
    expect(parseTalerSummary({ error: "not found" })).toBeNull();
    expect(parseTalerSummary(null)).toBeNull();
    expect(parseTalerSummary([SUMMARY])).toBeNull();
  });
});

describe("ряды", () => {
  it("читает живой ряд", () => {
    const rows = parseTalerSeries(SERIES, "1d");
    expect(rows).not.toBeNull();
    expect(rows).toHaveLength(2);
    expect(rows?.[0].amount).toBe(BigInt("70119119430617527"));
    expect(rows?.[0].oursAmount).toBe(BigInt("34486233364689743"));
    expect(rows?.[1].txs).toBe(58);
  });

  it("не тот шаг — отказ", () => {
    expect(parseTalerSeries(SERIES, "1h")).toBeNull();
  });

  it("ряд не из шести элементов — отказ целиком", () => {
    expect(parseTalerSeries({ interval: "1d", rows: [[1796947200, 1, "1", 1, 0]] }, "1d")).toBeNull();
  });

  it("время не по возрастанию — отказ целиком", () => {
    expect(
      parseTalerSeries(
        { interval: "1d", rows: [[1797033600, 1, "1", 1, 0, "0"], [1796947200, 1, "1", 1, 0, "0"]] },
        "1d",
      ),
    ).toBeNull();
  });

  it("пустой ряд законен", () => {
    expect(parseTalerSeries({ interval: "1d", rows: [] }, "1d")).toEqual([]);
  });

  it("доля больше целого — отказ: такого не бывает", () => {
    expect(
      parseTalerSeries({ interval: "1d", rows: [[1796947200, 1, "100", 1, 1, "200"]] }, "1d"),
    ).toBeNull();
  });
});

describe("суммы планок", () => {
  it("пример задания: 7967670000000000 при 12 знаках → 7 967,67", () => {
    expect(formatPlanck(BigInt("7967670000000000"), 12, "ru").replace(/[\u00a0\u202f]/g, " ")).toBe("7 967,67");
    expect(formatPlanck(BigInt("7967670000000000"), 12, "en")).toBe("7,967.67");
  });

  it("пример задания: 4000000000 → «< 0,01»", () => {
    expect(formatPlanck(BigInt(4000000000), 12, "ru")).toBe("< 0,01");
    expect(formatPlanck(BigInt(4000000000), 12, "en")).toBe("< 0.01");
  });

  it("ноль — это ноль, а не «мало»", () => {
    expect(formatPlanck(BigInt(0), 12, "ru")).toBe("0");
  });

  it("не завышаем чужое число: отсекаем, а не округляем вверх", () => {
    // 0,918751481482 TAL — показываем 0,91, а не 0,92.
    expect(formatPlanck(BigInt(918751481482), 12, "ru")).toBe("0,91");
  });

  it("суммы за пределом точного целого JavaScript считаются верно", () => {
    expect(formatPlanck(BigInt("70119119430617527"), 12, "en")).toBe("70,119.11");
  });
});

describe("устаревание", () => {
  const now = 1797192243309;
  it("9 мин 59 с — свежо; 10 мин 01 с — приписка", () => {
    expect(isSummaryStale(now - (9 * 60 + 59) * 1000, now)).toBe(false);
    expect(isSummaryStale(now - (10 * 60 + 1) * 1000, now)).toBe(true);
  });
  it("штамп из будущего ветхим не считается", () => {
    expect(isSummaryStale(now + 60_000, now)).toBe(false);
  });
});

describe("окно графика", () => {
  const mk = (t: number) => ({ t, transfers: 1, amount: BigInt(1), txs: 1, oursTransfers: 0, oursAmount: BigInt(0) });
  it("дневной ряд не обрезается вовсе, часовой — до 72", () => {
    const days = Array.from({ length: 300 }, (_, i) => mk(i * 86400));
    expect(takeSeriesWindow(days, "1d")).toHaveLength(300);
    const hours = Array.from({ length: 2160 }, (_, i) => mk(i * 3600));
    expect(takeSeriesWindow(hours, "1h")).toHaveLength(TALER_HOUR_WINDOW);
  });
  it("короткий ряд не растягивается и порядок сохраняется", () => {
    const rows = [mk(1), mk(2), mk(3)];
    expect(takeSeriesWindow(rows, "1d")).toEqual(rows);
  });
});

describe("итоги ряда (этап 3)", () => {
  const mk = (t: number, amount: string, transfers = 1, oursAmount = "0", oursTransfers = 0) => ({
    t,
    transfers,
    amount: BigInt(amount),
    txs: null,
    oursTransfers,
    oursAmount: BigInt(oursAmount),
  });

  /** Тест 1 задания: сумма за пределом точного целого JavaScript. */
  it("две строки по 9007199254740993 дают ровно 18014398509481986 планок", () => {
    const rows = [mk(1, "9007199254740993"), mk(2, "9007199254740993")];
    const totals = talerTotals(rows)!;
    expect(totals.all.amount).toBe(BigInt("18014398509481986"));
    // Через number это было бы 18014398509481984 — и «18 014,39» не сошлось бы.
    expect(formatPlanck(totals.all.amount, 12, "ru").replace(/[\u00a0\u202f]/g, " ")).toBe("18 014,39");
  });

  /** Тест 2: из 31 строки берутся 30 последних, первая не входит. */
  it("за 30 суток — тридцать последних строк, первая из тридцати одной не входит", () => {
    const rows = Array.from({ length: 31 }, (_, i) =>
      mk(i + 1, i === 0 ? "1000000000000000" : "1000000000000"),
    );
    const totals = talerTotals(rows)!;
    expect(totals.all.transfers).toBe(31);
    expect(totals.last30!.transfers).toBe(TALER_RECENT_DAYS);
    expect(totals.last30!.amount).toBe(BigInt("30000000000000"));
    expect(totals.all.amount).toBe(BigInt("1030000000000000"));
  });

  /** Тест 3: доля моста в итогах — сумма пятого и шестого элементов строк. */
  it("доля моста складывается своими столбцами и не превышает целого", () => {
    const rows = [mk(1, "100", 4, "40", 2), mk(2, "200", 6, "60", 1)];
    const totals = talerTotals(rows)!;
    expect(totals.all.amount).toBe(BigInt(300));
    expect(totals.all.oursAmount).toBe(BigInt(100));
    expect(totals.all.oursTransfers).toBe(3);
    expect(totals.all.oursAmount <= totals.all.amount).toBe(true);
    // Строка, где доля больше целого, не доходит до суммы вовсе: её отвергает разбор.
    expect(parseTalerSeries({ interval: "1d", rows: [[1, 1, "100", 1, 1, "200"]] }, "1d")).toBeNull();
  });

  /** Тест 4: меньше тридцати строк — строки «за 30 суток» нет. */
  it("двадцать девять суток — второго итога нет, а не «почти 30»", () => {
    const rows = Array.from({ length: 29 }, (_, i) => mk(i + 1, "1"));
    expect(talerTotals(rows)!.last30).toBeNull();
    expect(talerTotals(rows.slice(0, 30 - 1))!.all.transfers).toBe(29);
  });

  it("пустой ряд итогов не даёт вовсе (не нули)", () => {
    expect(talerTotals([])).toBeNull();
  });

  /** Тест 6: дневной ряд рисуется целиком, а часовой по-прежнему окном. */
  it("«по дням» отдаёт все строки, «по часам» — последние 72", () => {
    const days = Array.from({ length: 1011 }, (_, i) => mk(i * 86400 + 1, "1"));
    expect(takeSeriesWindow(days, "1d")).toHaveLength(1011);
    const hours = Array.from({ length: 2160 }, (_, i) => mk(i * 3600 + 1, "1"));
    expect(takeSeriesWindow(hours, "1h")).toHaveLength(TALER_HOUR_WINDOW);
  });

  it("итоги переживают дорогу до браузера без потери точности", () => {
    const rows = [mk(1, "9007199254740993", 3, "9007199254740993", 3), mk(2, "1", 1)];
    const totals = talerTotals(rows)!;
    const back = parseTotals(JSON.parse(JSON.stringify(serializeTotals(totals))));
    expect(back).toEqual(totals);
    expect(back!.all.amount).toBe(BigInt("9007199254740994"));
  });

  it("итоги не той формы — итогов нет, а не нули", () => {
    expect(parseTotals(null)).toBeNull();
    expect(parseTotals({ all: [1, "1", 0] })).toBeNull();
    // Сумма числом, а не строкой: точность уже потеряна где-то по дороге.
    expect(parseTotals({ all: [1, 100, 0, "0"], last30: null })).toBeNull();
    // Доля больше целого — ответ не верен.
    expect(parseTotals({ all: [1, "100", 1, "200"], last30: null })).toBeNull();
    expect(parseTotals({ all: [1, "100", 0, "0"], last30: [1, "100", 2, "0"] })).toBeNull();
  });
});

/**
 * Серверная половина блока (этап 3, раздел 4): что получается из двух ответов
 * службы. Сам запрос с кэшем здесь не проверяется — он проверен живым прогоном.
 */
describe("данные блока на сервере", () => {
  it("оба ответа живые — есть и сводка, и итоги", () => {
    const data = talerServerData(SUMMARY, SERIES);
    expect(data).not.toBeNull();
    expect(data!.summaryRaw).toBe(SUMMARY);
    expect(data!.totals!.all[1]).toBe("72620916622063343");
    // Суток меньше тридцати — второго итога нет.
    expect(data!.totals!.last30).toBeNull();
  });

  /** Тест 5 задания: ряд отдал 503 — итогов нет, строка за сутки остаётся. */
  it("ряд не ответил — итогов нет, а сводка остаётся", () => {
    const data = talerServerData(SUMMARY, null);
    expect(data).not.toBeNull();
    expect(data!.totals).toBeNull();
    expect(parseTalerSummary(data!.summaryRaw)?.last24h?.transfers).toBe(12);
  });

  it("ряд не той формы — итогов нет (а не половина ряда)", () => {
    expect(talerServerData(SUMMARY, { interval: "1h", rows: [] })!.totals).toBeNull();
    expect(talerServerData(SUMMARY, { interval: "1d", rows: [[1, 1, "1", 1, 0]] })!.totals).toBeNull();
  });

  it("сводка молчит или не прошла разбор — блока службы нет вовсе", () => {
    expect(talerServerData(null, SERIES)).toBeNull();
    expect(talerServerData({ ...SUMMARY, check: "mismatch" }, SERIES)).toBeNull();
  });
});
