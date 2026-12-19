import { describe, expect, it } from "vitest";
import {
  feedOf,
  fetchMarkets,
  isCurrentQuote,
  marketFetchOrder,
  parseFredCsv,
  parseMetalPrice,
  parseYahooChart,
  stalestQuote,
  stalestQuoteAt,
  MARKET_INSTRUMENTS,
} from "@/lib/markets";

/**
 * Табло читается открытыми источниками, и у инструмента их **несколько**:
 * первый основной, остальные запас. За два месяца табло переезжало четырежды
 * (Stooq → CNBC → Yahoo → FRED и api.nasdaq.com), и каждый раз между смертью
 * источника и правкой карточка стояла ветхой сутками. Запас снимает эту цену.
 *
 * Разбор ответа каждой службы — чистая функция и проверяется тестом, а не
 * живым запросом: именно здесь источник данных и ломается.
 */

// ——— FRED: дневные закрытия индексов, официальный ряд ———

describe("parseFredCsv", () => {
  const csv = [
    "observation_date,DJIA",
    "2026-11-17,50011.11",
    "2026-11-18,50198.17",
    "2026-11-19,49097.06",
    "2026-11-20,48147.33",
  ].join("\n");

  it("берёт последнее закрытие и ход дня по двум последним точкам ряда", () => {
    const q = parseFredCsv("DJI", csv);
    expect(q?.last).toBe(48147.33);
    expect(q?.date).toBe("2026-11-20");
    // Живая сверка 21 ноября: тот же ход, что отдавал прежний источник, −1,934 %.
    expect(q?.changePct).toBeCloseTo(-1.934, 3);
    // Ни времени, ни размаха дня ряд не содержит, и подставлять их нечем.
    expect(q?.time).toBeNull();
    expect(q?.high).toBeNull();
    expect(q?.low).toBeNull();
    expect(q?.open).toBeNull();
  });

  it("пропуск в ряду читается как пропуск, а не как нуль", () => {
    // Выходной день у FRED обозначен точкой. Ноль означал бы падение индекса
    // в нуль и перевернул бы ход дня.
    const q = parseFredCsv("DJI", ["observation_date,DJIA", "2026-11-19,49097.06", "2026-11-20,."].join("\n"));
    expect(q?.last).toBe(49097.06);
    expect(q?.date).toBe("2026-11-19");
    expect(q?.changePct).toBeNull();
  });

  it("чужой ряд в заголовке — не наша карточка", () => {
    expect(parseFredCsv("DJI", ["observation_date,SP500", "2026-11-20,7175.83"].join("\n"))).toBeNull();
  });

  it("одна точка даёт цену без хода дня", () => {
    const q = parseFredCsv("GSPC", ["observation_date,SP500", "2026-11-20,7175.83"].join("\n"));
    expect(q?.last).toBe(7175.83);
    expect(q?.changePct).toBeNull();
  });

  it("пустое тело и страница с ошибкой дают null", () => {
    expect(parseFredCsv("DJI", "")).toBeNull();
    expect(parseFredCsv("DJI", "<html>Service Unavailable</html>")).toBeNull();
  });

  it("ряд FRED на ключ чужого источника не кладётся", () => {
    expect(parseFredCsv("XAU", csv)).toBeNull();
  });
});

// ——— Yahoo: внутридневная цена, ход дня и размах ———

describe("parseYahooChart", () => {
  // Живой ответ 19 декабря 2026 (сокращён до читаемых полей).
  const chart = (meta: Record<string, unknown>, open?: number) =>
    JSON.stringify({
      chart: { result: [{ meta, ...(open === undefined ? {} : { indicators: { quote: [{ open: [open] }] } }) }] },
    });
  const dji = {
    symbol: "^DJI",
    regularMarketTime: 1797630041,
    regularMarketPrice: 49574.63,
    regularMarketChangePercent: 1.227,
    regularMarketDayHigh: 49850.11,
    regularMarketDayLow: 49019.63,
    chartPreviousClose: 48993.88,
  };

  it("берёт цену, ход дня, размах и штамп рынка", () => {
    const q = parseYahooChart("DJI", chart(dji, 49100.5));
    expect(q?.source).toBe("yahoo");
    expect(q?.sourceSymbol).toBe("^DJI");
    expect(q?.last).toBe(49574.63);
    expect(q?.changePct).toBeCloseTo(1.227, 3);
    expect(q?.high).toBe(49850.11);
    expect(q?.low).toBe(49019.63);
    expect(q?.open).toBe(49100.5);
    expect(q?.date).toBe("2026-12-18");
  });

  it("без готового процента считает ход от прошлого закрытия", () => {
    const q = parseYahooChart("DJI", chart({ ...dji, regularMarketChangePercent: undefined }));
    expect(q?.changePct).toBeCloseTo(((49574.63 - 48993.88) / 48993.88) * 100, 6);
  });

  it("чужой символ в ответе — не наша карточка", () => {
    // Иначе опечатка в реестре тихо повесила бы цену другого инструмента.
    expect(parseYahooChart("DJI", chart({ ...dji, symbol: "^GSPC" }))).toBeNull();
  });

  it("ошибка, пустой результат, нулевая цена и не-JSON дают null", () => {
    expect(parseYahooChart("DJI", JSON.stringify({ chart: { error: { code: "Not Found" } } }))).toBeNull();
    expect(parseYahooChart("DJI", JSON.stringify({ chart: { result: [] } }))).toBeNull();
    expect(parseYahooChart("DJI", chart({ ...dji, regularMarketPrice: 0 }))).toBeNull();
    expect(parseYahooChart("DJI", "<html>429</html>")).toBeNull();
  });

  it("фьючерс металла читается запасным источником того же металла", () => {
    const q = parseYahooChart("XAU", chart({ symbol: "GC=F", regularMarketPrice: 3677.9, regularMarketChangePercent: -1.518 }));
    expect(q?.last).toBe(3677.9);
    expect(q?.source).toBe("yahoo");
    expect(q?.unit).toBe("usd");
  });
});

// ——— api.gold-api.com: спотовая цена металла ———

describe("parseMetalPrice", () => {
  const body = JSON.stringify({
    currency: "USD",
    currencySymbol: "$",
    exchangeRate: 1,
    name: "Gold",
    price: 3539.0,
    symbol: "XAU",
    updatedAt: "2026-11-21T07:21:37Z",
  });

  it("читает цену и штамп службы", () => {
    const q = parseMetalPrice("XAU", body);
    expect(q?.last).toBe(3539);
    expect(q?.date).toBe("2026-11-21");
    expect(q?.time).toBe("07:21:37");
    expect(q?.name).toBe("gold");
    expect(q?.group).toBe("metal");
  });

  it("хода за день не выдумывает: служба его не сообщает", () => {
    // Посчитать его можно было бы только по нашему прежнему снимку — то есть
    // выдать своё вычисление за факт источника.
    expect(parseMetalPrice("XAU", body)?.changePct).toBeNull();
  });

  it("цена не в долларах под подписью «$» не идёт", () => {
    const eur = JSON.parse(body);
    eur.currency = "EUR";
    expect(parseMetalPrice("XAU", JSON.stringify(eur))).toBeNull();
  });

  it("ответ про другой металл на нашу карточку не кладётся", () => {
    const silver = JSON.parse(body);
    silver.symbol = "XAG";
    expect(parseMetalPrice("XAU", JSON.stringify(silver))).toBeNull();
  });

  it("нулевая и отсутствующая цена дают null", () => {
    const zero = JSON.parse(body);
    zero.price = 0;
    expect(parseMetalPrice("XAU", JSON.stringify(zero))).toBeNull();
    const none = JSON.parse(body);
    delete none.price;
    expect(parseMetalPrice("XAU", JSON.stringify(none))).toBeNull();
  });
});

describe("реестр инструментов", () => {
  it("девять карточек, ключи свои и неповторимые", () => {
    expect(MARKET_INSTRUMENTS).toHaveLength(9);
    const keys = MARKET_INSTRUMENTS.map((i) => i.symbol);
    expect(new Set(keys).size).toBe(keys.length);
    // Ключ — наш, а не записи чужой службы: «^DJI», «GC=F» и «CL=F» были
    // записью Yahoo, и после переезда источников они стали бы ложью внутри
    // наших же данных.
    for (const k of keys) {
      expect(k.startsWith("^")).toBe(false);
      expect(k).not.toContain("=");
    }
  });

  it("у каждой карточки есть запасной источник, и у каждого — своё имя инструмента", () => {
    for (const i of MARKET_INSTRUMENTS) {
      // Один источник — это ровно то узкое место, из-за которого табло
      // ветшало при каждой смерти чужой службы.
      expect(i.feeds.length).toBeGreaterThanOrEqual(2);
      const sources = i.feeds.map((f) => f.source);
      // Два источника одного вида у инструмента — спор двух имён: `feedOf`
      // вернул бы первое, и второе молчало бы.
      expect(new Set(sources).size).toBe(sources.length);
      for (const f of i.feeds) {
        expect(["yahoo", "fred", "metal"]).toContain(f.source);
        expect(f.sourceSymbol.length).toBeGreaterThan(0);
        expect(feedOf(i, f.source)).toEqual(f);
      }
    }
  });

  it("у металла спот стоит первым, у индексов — внутридневная цена", () => {
    // Карточка зовётся «золото», то есть металл, а не ближний контракт COMEX:
    // спот ей отвечает честнее, а фьючерс Yahoo стоит запасом (он честнее
    // пустой карточки, и чьё это число, подписано источником).
    for (const i of MARKET_INSTRUMENTS.filter((x) => x.group === "metal")) {
      expect(i.feeds[0].source).toBe("metal");
      expect(i.feeds[1].source).toBe("yahoo");
    }
    for (const i of MARKET_INSTRUMENTS.filter((x) => x.group !== "metal")) {
      expect(i.feeds[0].source).toBe("yahoo");
      expect(i.feeds[1].source).toBe("fred");
    }
  });

  it("карточка снимка годна со своим ключом и любым живым источником", () => {
    expect(isCurrentQuote({ symbol: "XAU", source: "metal" })).toBe(true);
    // Запас на то и запас: его числом табло живёт, пока основной молчит.
    expect(isCurrentQuote({ symbol: "XAU", source: "yahoo" })).toBe(true);
    expect(isCurrentQuote({ symbol: "DJI", source: "fred" })).toBe(true);
    // Ключи прежней формы — чужие: снимок с ними должен отсеиваться, а не
    // оставаться на табло вторыми карточками того же металла. Так же уходит
    // снятая карточка: «ES=F» в снимке не оживает.
    expect(isCurrentQuote({ symbol: "GC=F", source: "metal" })).toBe(false);
    expect(isCurrentQuote({ symbol: "^DJI", source: "fred" })).toBe(false);
    expect(isCurrentQuote({ symbol: "ES=F", source: "fred" })).toBe(false);
    // Источник, которым мы больше не читаем: число стояло бы под подписью
    // службы, которой у нас нет, а отчёт мерил бы возраст несуществующего.
    expect(isCurrentQuote({ symbol: "IXIC", source: "nasdaq" })).toBe(false);
    // Чужой для этого инструмента источник: у индекса спота металлов не бывает.
    expect(isCurrentQuote({ symbol: "DJI", source: "metal" })).toBe(false);
    expect(isCurrentQuote({ symbol: "XAU", source: undefined })).toBe(false);
  });
});

/**
 * Порядок обхода. Служба, режущая частоту, отказывает **началу** обхода,
 * поэтому очередь строится по нашему собственному факту — когда мы об
 * инструменте спрашивали, — а не по штампу котировки: штамп принадлежит рынку,
 * у закрытого рынка он не двигается, и такой инструмент навсегда оставался
 * самым ветхим, навсегда стоял первым и навсегда получал 429.
 */
describe("marketFetchOrder", () => {
  const at = (k: number) => `2026-11-18T10:${String(k).padStart(2, "0")}:00.000Z`;

  it("ещё не спрошенные идут первыми, в порядке списка", () => {
    const order = marketFetchOrder({ DJI: at(0), XAU: at(0) });
    expect(order.map((i) => i.symbol).slice(0, 3)).toEqual(["IXIC", "GSPC", "WTI"]);
    expect(order).toHaveLength(MARKET_INSTRUMENTS.length);
  });

  it("спрошенные раньше идут раньше спрошенных позже", () => {
    const asked = Object.fromEntries(MARKET_INSTRUMENTS.map((i, k) => [i.symbol, at(k)]));
    const order = marketFetchOrder(asked);
    expect(order[0].symbol).toBe("DJI");
    expect(order[order.length - 1].symbol).toBe("XPD");
  });

  it("отказ по частоте очередь двигает: спрошенный уходит в хвост", () => {
    const asked: Record<string, string> = {};
    const head = marketFetchOrder(asked).slice(0, 2).map((i) => i.symbol);
    expect(head).toEqual(["DJI", "IXIC"]);
    for (const symbol of head) asked[symbol] = at(0);
    const next = marketFetchOrder(asked);
    expect(next.slice(0, 2).map((i) => i.symbol)).toEqual(["GSPC", "WTI"]);
    expect(next.slice(-2).map((i) => i.symbol)).toEqual(head);
  });

  it("пустая карта спросов — порядок списка", () => {
    expect(marketFetchOrder({}).map((i) => i.symbol)).toEqual(MARKET_INSTRUMENTS.map((i) => i.symbol));
  });

  it("чужой символ в карте спросов обход не ломает", () => {
    expect(marketFetchOrder({ "GC=F": at(0) })).toHaveLength(MARKET_INSTRUMENTS.length);
  });
});

/**
 * Отказ по частоте — свойство окна одной службы, поэтому обход прекращается
 * только у неё: у двух остальных свой бюджет, и отказ FRED не повод оставить
 * табло без металлов. (Замер 18 ноября на Yahoo: около одной котировки в
 * полминуты, и от паузы между запросами это не зависело.)
 */
describe("fetchMarkets", () => {
  const throttled = () => new Response("Too Many Requests", { status: 429 });
  const answer = (url: string): Response => {
    const u = String(url);
    if (u.includes("fredgraph.csv")) {
      const id = u.split("id=")[1];
      return new Response(`observation_date,${id}\n2026-11-19,2\n2026-11-20,3\n`, { status: 200 });
    }
    if (u.includes("finance/chart/")) {
      const sym = decodeURIComponent(u.split("finance/chart/")[1].split("?")[0]);
      return new Response(
        JSON.stringify({
          chart: { result: [{ meta: { symbol: sym, regularMarketPrice: 7, regularMarketTime: 1764000000 } }] },
        }),
        { status: 200 },
      );
    }
    const metal = u.split("/price/")[1];
    return new Response(
      JSON.stringify({ symbol: metal, price: 5, currency: "USD", updatedAt: "2026-11-21T07:21:37Z" }),
      { status: 200 },
    );
  };

  it("берёт всё табло, когда службы отвечают, и запас не спрашивает", async () => {
    const seen: string[] = [];
    const { quotes, asked } = await fetchMarkets(MARKET_INSTRUMENTS, {
      gapMs: 0,
      fetchImpl: async (u) => {
        seen.push(String(u));
        return answer(u as string);
      },
    });
    expect(quotes).toHaveLength(9);
    expect(asked).toHaveLength(9);
    // Девять запросов, а не восемнадцать: запасной источник спрашивается
    // только тогда, когда основной не ответил.
    expect(seen).toHaveLength(9);
  });

  it("отказ основного источника тут же читается запасным, в том же проходе", async () => {
    // Главное решение починки: карточка не ждёт следующего часа. Yahoo у пяти
    // карточек первый, FRED у них запасной — и наоборот у металлов.
    const { quotes } = await fetchMarkets(MARKET_INSTRUMENTS, {
      gapMs: 0,
      fetchImpl: async (u) =>
        String(u).includes("finance/chart/") ? new Response("Forbidden", { status: 403 }) : answer(u as string),
    });
    expect(quotes).toHaveLength(9);
    expect(quotes.filter((q) => q.source === "fred").map((q) => q.symbol)).toEqual([
      "DJI",
      "IXIC",
      "GSPC",
      "WTI",
      "NGAS",
    ]);
    expect(quotes.filter((q) => q.source === "metal")).toHaveLength(4);
  });

  it("отказ одной службы по частоте не лишает табло чужих карточек", async () => {
    // Счёт отказов — по источнику, а не на всё табло: иначе три 429 от Yahoo
    // гасили бы металлы, за которыми стоит совсем другая служба.
    const { quotes } = await fetchMarkets(MARKET_INSTRUMENTS, {
      gapMs: 0,
      fetchImpl: async (u) =>
        String(u).includes("finance/chart/") || String(u).includes("fredgraph.csv")
          ? throttled()
          : answer(u as string),
    });
    expect(quotes.map((q) => q.symbol).sort()).toEqual(["XAG", "XAU", "XPD", "XPT"]);
    expect(quotes.every((q) => q.source === "metal")).toBe(true);
  });

  it("прекращает обход источника после трёх отказов по частоте подряд", async () => {
    const seen: string[] = [];
    const { quotes, asked } = await fetchMarkets(MARKET_INSTRUMENTS, {
      gapMs: 0,
      fetchImpl: async (u) => {
        seen.push(String(u));
        return throttled();
      },
    });
    expect(quotes).toEqual([]);
    // По три запроса на каждую из трёх служб: дальше — заведомые отказы.
    expect(seen).toHaveLength(9);
    expect(seen.filter((u) => u.includes("finance/chart/"))).toHaveLength(3);
    expect(seen.filter((u) => u.includes("fredgraph.csv"))).toHaveLength(3);
    expect(seen.filter((u) => u.includes("/price/"))).toHaveLength(3);
    // Спрос записан у тех инструментов, о которых мы успели спросить хоть один
    // источник: очередь обхода должна двигаться и при отказах. У нефти к этому
    // мигу исчерпаны **оба** источника, и спроса у неё нет — в следующем
    // проходе она первая.
    expect(asked).toEqual(["DJI", "IXIC", "GSPC", "XAU", "XAG", "XPT"]);
  });

  it("прошедшая котировка счёт отказов обнуляет", async () => {
    let n = 0;
    const metals = MARKET_INSTRUMENTS.filter((i) => i.group === "metal");
    const { quotes, asked } = await fetchMarkets(metals, {
      gapMs: 0,
      // Спот отказывает через раз, фьючерс Yahoo молчит: каждая вторая
      // карточка приходит, и бюджет спота не считается исчерпанным.
      fetchImpl: async (u) =>
        String(u).includes("/price/") ? (++n % 2 === 0 ? answer(u as string) : throttled()) : throttled(),
    });
    expect(asked).toHaveLength(4);
    expect(quotes).toHaveLength(2);
  });

  it("отказ не по частоте обход не прекращает — он про инструмент, а не про бюджет", async () => {
    const { quotes, asked } = await fetchMarkets(MARKET_INSTRUMENTS, {
      gapMs: 0,
      fetchImpl: async (u) =>
        String(u).includes("XAU") || String(u).includes("GC%3DF") || String(u).includes("GC=F")
          ? new Response("Not Found", { status: 404 })
          : answer(u as string),
    });
    expect(asked).toHaveLength(9);
    expect(quotes.map((q) => q.symbol)).not.toContain("XAU");
    expect(quotes).toHaveLength(8);
  });
});

/**
 * Самая ветхая карточка табло — это и есть здоровье источников. Мерить его
 * временем записи снимка нельзя: пустой ответ его перезаписывает, то есть
 * время записи всегда свежее. Штамп нашего взятия у каждой карточки свой, и
 * ветхая карточка называет свой источник — отчёт говорит, какая из трёх
 * служб замолчала.
 */
describe("stalestQuote", () => {
  const q = (symbol: string, gotAt?: string) => ({ symbol, source: "yahoo", gotAt }) as never;

  it("возвращает самую давнюю карточку, а не только её возраст", () => {
    const found = stalestQuote([
      q("DJI", "2026-11-20T14:00:00.000Z"),
      q("XAU", "2026-11-20T09:30:00.000Z"),
      q("XAG", "2026-11-20T12:00:00.000Z"),
    ]);
    expect(found?.quote.symbol).toBe("XAU");
    expect(found?.at.toISOString()).toBe("2026-11-20T09:30:00.000Z");
  });

  it("пустое табло — возраст неизвестен, а не нулевой", () => {
    expect(stalestQuote([])).toBeNull();
    expect(stalestQuoteAt([])).toBeNull();
  });

  it("снимок прежней формы без штампов читается как «неизвестно»", () => {
    expect(stalestQuoteAt([q("DJI"), q("XAU")])).toBeNull();
  });

  it("карточка без штампа рядом со штампованными не прячет ветхую", () => {
    expect(stalestQuoteAt([q("DJI"), q("XAU", "2026-11-20T09:30:00.000Z")])?.toISOString()).toBe(
      "2026-11-20T09:30:00.000Z",
    );
  });
});
