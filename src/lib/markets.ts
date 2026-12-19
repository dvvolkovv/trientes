// Традиционные рынки — открытыми источниками без ключа. Данные
// задержанные/индикативные, не биржевой поток.
//
// Главное решение модуля с 19 декабря 2026: **у инструмента не один источник, а
// список**, и обход пробует их по порядку в одном проходе. За два месяца табло
// переезжало четырежды (Stooq → CNBC → Yahoo → FRED и api.nasdaq.com), и каждый
// раз правка была одна и та же — «сменить адрес у инструмента», а между правкой
// и бедой карточка стояла ветхой сутками. Запас снимает эту цену: пока отвечает
// хоть один источник, карточка наполняется, а кто именно её отдал, видно и на
// табло, и в ночном отчёте.
//
// Что случилось 19 декабря: **FRED закрылся** — `fredgraph.csv` отвечает нашему
// адресу **403** (Akamai) на любой подписи клиента, кроме браузерной, а с
// браузерной по-прежнему подвешивает запрос. На нём висели пять карточек из
// девяти (DJI, IXIC, GSPC, WTI, NGAS), и самая ветхая простояла 4,5 часа к
// утреннему отчёту. В тот же час живой замер показал, что **Yahoo снова отвечает
// нашему адресу**: 200 за 0,1 с по всем пяти инструментам, пятнадцать запросов
// подряд без единого 429 (в ноябре он отвечал 429 на всё — отсюда и переезд на
// FRED). Поэтому Yahoo снова первый, а FRED остался запасным: он официален и,
// если снимет отказ, будет честным вторым номером.
//
// Почему не один источник, как было до 21 ноября 2026. Всё табло читалось у
// открытой службы графиков Yahoo, и живой замер показал её бюджет для нашего
// адреса: около одной котировки в полминуты, причём от паузы между запросами
// он не зависит. Десять инструментов при таком бюджете обходятся часами, а в
// пачке отказов (21 ноября служба отвечала 429 **на всё**, включая
// многосимвольные виды и запрос с cookie) не обходятся вовсе: самая ветхая
// карточка табло простояла 16 часов, и это видно глазом. Один враждебный
// источник на десять инструментов — не источник, а узкое место.
//
// Кто что отдаёт (всё проверено живым запросом 21 ноября 2026):
//
// • FRED (Федеральный резерв, Сент-Луис) — `fredgraph.csv?id=…` без ключа и
//   без месячного запаса: дневные закрытия DJIA, SP500, NASDAQCOM. Это
//   официальный ряд самого индекса; задержка 0–1 день, ход за день считается
//   по двум последним точкам **того же ряда** (автор числа один). Сверка с
//   прежним источником сошлась дословно: DJIA 48 147,33 и −1,934 %.
// • api.gold-api.com — спотовая цена металла (XAU, XAG, XPT, XPD) без ключа,
//   свежая на минуту. Хода за день она не сообщает, и мы его не выдумываем:
//   карточка остаётся без процента, а не с нашим вычислением под видом факта.
//   Названия карточек табло всегда были «золото», «серебро», — то есть металл,
//   а не ближний контракт COMEX, и спот им отвечает честнее.
// • FRED же отдаёт энергоносители: `DCOILWTICO` (нефть WTI, Кушинг) и
//   `DHHNGSP` (газ, Henry Hub). Это спотовая цена сырья с задержкой в
//   несколько дней, а не ближний контракт NYMEX, — ровно тот же выбор, что у
//   металлов: карточка табло называется «нефть», то есть сырьё, и дата ряда у
//   неё на виду.
//
// Почему больше нет api.nasdaq.com (служба владельца индекса, источник Nasdaq
// Composite с 21 ноября по 18 декабря 2026). С 17 декабря она не отвечает
// нашему адресу **вовсе**: соединение не устанавливается (curl отдаёт код 000
// за 0,09 с) — ни с браузерным UA, ни с нашим, ни с `Accept: application/json`.
// Это не бюджет окна и не 403, а отказ на уровне сети, и пережидать его
// нечем. Карточка IXIC простояла ветхой 27 часов, и это видел ночной отчёт.
// Nasdaq Composite переехал на **тот же FRED**, который уже обслуживает Dow и
// S&P: ряд `NASDAQCOM` — официальное дневное закрытие индекса (живая сверка 18
// декабря: 24 420,18 за 17 декабря). Цена переезда названа честно: у карточки
// больше нет дневного размаха и прошлого закрытия от владельца индекса, а ход
// за день считается по двум последним точкам ряда — ровно как у двух соседних
// индексов. Единообразие здесь дороже двух полей, которых на табло и не видно.
//
// Про Yahoo и его бюджет. 21 ноября 2026 он отвечал нашему адресу 429 **на
// всё** — на график одного символа, на многосимвольные виды, на оба входа
// (query1, query2), с cookie `A3` от fc.yahoo.com и без неё; три его карточки
// простояли ветхими 18 часов. 19 декабря тот же адрес отвечает мгновенно и
// бюджета не показывает вовсе. Служба переменчива, и ровно поэтому она теперь
// **первый из двух**, а не единственный: пауза между запросами к ней оставлена
// прежней (1,2 с), счёт отказов по частоте у неё свой, а при трёх подряд обход
// переходит на её запас, вместо того чтобы бросить инструмент до следующего часа.
//
// Энергия и металлы у Yahoo — ближний контракт (`CL=F`, `NG=F`, `GC=F`…), а у
// FRED и gold-api — спот. Карточки табло зовутся «нефть», «золото», то есть
// сырьё, и спот им отвечает честнее — но фьючерс ближнего месяца честнее пустой
// карточки, а чьё это число, подписано источником (живая сверка 19 декабря:
// золото 3677,9 фьючерсом против 3657,75 спотом — 0,6 %).
//
// Поэтому **карточки фьючерса на S&P больше нет**: это контракт CME, его цену
// без ключа не отдаёт никто (ни FRED, ни Nasdaq, ни CBOE — у последнего
// `cdn.cboe.com` отвечает нашему адресу 403 Cloudflare), а сам индекс S&P 500
// на табло и так стоит своей карточкой от FRED. Девять карточек, которые мы
// умеем наполнить, честнее десяти, из которых одна всегда вчерашняя.
//
// Почему не CNBC (источник до 18 ноября): с 16 ноября 2026, 23:08,
// quote.cnbc.com отвечает нашему адресу 403 на любой запрос — с браузерным UA,
// с referer и origin тоже. Почему не Stooq и не CME: Stooq отдаёт 404 на
// запрос котировок, а cmegroup.com банит адрес за автоматический доступ (их же
// Data Terms of Use его запрещают). Почему не Twelve Data, хотя ключ лежит в
// `.env`: на тарифе Basic из инструментов табло доступен один (XAU/USD).
// Почему не ключи с регистрацией (Finnhub, Alpha Vantage, CryptoCompare): их
// надо заводить руками на почту владельца, а перечисленные выше источники
// закрывают ту же нужду без неё (то же решение, что в слайсе BL).

export type MarketGroup = "index" | "energy" | "metal";
export type MarketUnit = "usd" | "pts";

/** Кто отдаёт карточку. У карточки он один: два числа об одной цене — спор. */
export type MarketSource = "yahoo" | "fred" | "metal";

/**
 * Источник и то, как он зовёт этот инструмент: «^DJI» у Yahoo, «DJIA» у FRED,
 * «XAU» у металлов. Имя принадлежит паре «инструмент × источник», поэтому оно
 * лежит рядом с источником, а не отдельным полем инструмента.
 */
export type MarketFeed = { source: MarketSource; sourceSymbol: string };

export type MarketInstrument = {
  /**
   * Наш ключ инструмента: он живёт в снимке и в карте спросов, поэтому записи
   * чужой службы в нём нет. Прежние ключи были в записи Yahoo («^DJI»,
   * «GC=F»), и после переезда источников они стали бы ложью внутри наших же
   * данных — переименованы вместе со сменой ключа снимка на v3.
   */
  symbol: string;
  name: string; // display name (proper nouns) or i18n key handled at render
  group: MarketGroup;
  unit: MarketUnit;
  /**
   * Источники по порядку попытки: первый — основной, остальные — запас. Обход
   * переходит к следующему **в том же проходе**, иначе отказавший источник
   * оставлял бы карточку ветхой до следующего часа.
   */
  feeds: readonly MarketFeed[];
};

export type MarketQuote = Omit<MarketInstrument, "feeds"> & {
  /** Кто ответил. На табло и в отчёте видно именно его. */
  source: MarketSource;
  /** Как ответивший зовёт инструмент. */
  sourceSymbol: string;
  date: string | null;
  time: string | null;
  open: number | null;
  high: number | null;
  low: number | null;
  last: number | null; // close
  changePct: number | null; // session move
  /**
   * Наш штамп: когда эта котировка у нас появилась (ISO, UTC). Ставит его
   * `syncMarkets`, а не разбор ответа, — чтобы разбор остался чистым.
   *
   * Зачем он при живых `date`/`time`: те принадлежат **рынку**, и у закрытого
   * индекса стоят на закрытии. По ним не отличить замолчавший источник от
   * выходного дня, а именно это и надо знать отчёту здоровья.
   */
  gotAt?: string;
};

export const MARKET_INSTRUMENTS: MarketInstrument[] = [
  { symbol: "DJI", name: "Dow Jones", group: "index", unit: "pts", feeds: [{ source: "yahoo", sourceSymbol: "^DJI" }, { source: "fred", sourceSymbol: "DJIA" }] },
  { symbol: "IXIC", name: "Nasdaq Composite", group: "index", unit: "pts", feeds: [{ source: "yahoo", sourceSymbol: "^IXIC" }, { source: "fred", sourceSymbol: "NASDAQCOM" }] },
  { symbol: "GSPC", name: "S&P 500", group: "index", unit: "pts", feeds: [{ source: "yahoo", sourceSymbol: "^GSPC" }, { source: "fred", sourceSymbol: "SP500" }] },
  { symbol: "WTI", name: "crude", group: "energy", unit: "usd", feeds: [{ source: "yahoo", sourceSymbol: "CL=F" }, { source: "fred", sourceSymbol: "DCOILWTICO" }] },
  { symbol: "NGAS", name: "natgas", group: "energy", unit: "usd", feeds: [{ source: "yahoo", sourceSymbol: "NG=F" }, { source: "fred", sourceSymbol: "DHHNGSP" }] },
  // У металлов первый — спот (карточка зовётся «золото», а не «контракт»), а
  // фьючерс Yahoo стоит запасом: он даёт ещё и ход за день, которого у спота нет.
  { symbol: "XAU", name: "gold", group: "metal", unit: "usd", feeds: [{ source: "metal", sourceSymbol: "XAU" }, { source: "yahoo", sourceSymbol: "GC=F" }] },
  { symbol: "XAG", name: "silver", group: "metal", unit: "usd", feeds: [{ source: "metal", sourceSymbol: "XAG" }, { source: "yahoo", sourceSymbol: "SI=F" }] },
  { symbol: "XPT", name: "platinum", group: "metal", unit: "usd", feeds: [{ source: "metal", sourceSymbol: "XPT" }, { source: "yahoo", sourceSymbol: "PL=F" }] },
  { symbol: "XPD", name: "palladium", group: "metal", unit: "usd", feeds: [{ source: "metal", sourceSymbol: "XPD" }, { source: "yahoo", sourceSymbol: "PA=F" }] },
];

const BY_SYMBOL = new Map(MARKET_INSTRUMENTS.map((i) => [i.symbol, i]));

/** Запись источника у инструмента. Источник каждого вида у него не больше одного. */
export function feedOf(inst: MarketInstrument, source: MarketSource): MarketFeed | null {
  return inst.feeds.find((f) => f.source === source) ?? null;
}

/** Общая часть карточки: кто инструмент и кто ответил. */
function quoteBase(inst: MarketInstrument, feed: MarketFeed) {
  return {
    symbol: inst.symbol,
    name: inst.name,
    group: inst.group,
    unit: inst.unit,
    source: feed.source,
    sourceSymbol: feed.sourceSymbol,
  };
}

/**
 * Годна ли карточка прежнего снимка: знаем ли ключ **и** читаем ли мы ещё тем
 * источником, которым она снята.
 *
 * Источник проверяется затем, что инструмент переезжает (Nasdaq Composite —
 * 18 декабря 2026 с api.nasdaq.com на FRED), а слияние снимка переносит
 * прежние карточки, а не только обновляет их. Перенеси такую — и на табло
 * висит число, снятое у службы, которой у нас больше нет, под её же подписью,
 * а ночной отчёт жалуется на возраст несуществующего источника. Карточка
 * исчезает до первого удачного чтения живого источника (ближайший прогон,
 * он ходит трижды в час) — это честнее, чем чужая подпись под нашим числом.
 *
 * С 19 декабря источников у инструмента несколько, и карточка годна от любого
 * из них: запас на то и запас, что его числом табло живёт, пока основной молчит.
 */
export function isCurrentQuote(quote: { symbol?: unknown; source?: unknown }): boolean {
  if (typeof quote?.symbol !== "string") return false;
  const inst = BY_SYMBOL.get(quote.symbol);
  if (!inst) return false;
  return typeof quote.source === "string" && inst.feeds.some((f) => f.source === quote.source);
}

function num(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/,/g, "").replace(/%$/, "").trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/** Ход за день от прошлого закрытия. Оба числа — одного источника. */
function movePct(last: number, prevClose: number | null): number | null {
  if (prevClose === null || !(prevClose > 0)) return null;
  return ((last - prevClose) / prevClose) * 100;
}

/**
 * Ряд FRED (`observation_date,<ряд>`) → карточка индекса.
 *
 * Берутся две последние точки с числом: последняя — закрытие, предыдущая —
 * опора хода за день. Пропуск в ряду обозначен точкой («.»), и такие строки
 * пропускаются, а не читаются нулём: выходной день — не падение индекса в нуль.
 *
 * Заголовок обязан назвать тот ряд, о котором спросили: иначе опечатка в
 * ссылке повесила бы на карточку чужой индекс (тот же охранник, что проверка
 * символа у Yahoo).
 *
 * Времени у закрытия нет — только дата, и `time` остаётся пустым. Размаха дня
 * и открытия ряд не содержит, и подставлять их нечем.
 */
export function parseFredCsv(symbol: string, body: string): MarketQuote | null {
  const inst = BY_SYMBOL.get(symbol);
  const feed = inst ? feedOf(inst, "fred") : null;
  if (!inst || !feed) return null;

  const lines = body.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  const header = lines[0].split(",").map((c) => c.trim());
  if (header.length < 2 || header[1].toUpperCase() !== feed.sourceSymbol.toUpperCase()) return null;

  const points: Array<{ date: string; value: number }> = [];
  for (const line of lines.slice(1)) {
    const [date, rawValue] = line.split(",");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) continue;
    const value = num(rawValue);
    if (value === null || value <= 0) continue;
    points.push({ date, value });
  }
  if (points.length === 0) return null;
  const last = points[points.length - 1];
  const prev = points.length > 1 ? points[points.length - 2] : null;

  return {
    ...quoteBase(inst, feed),
    date: last.date,
    time: null,
    open: null,
    high: null,
    low: null,
    last: last.value,
    changePct: movePct(last.value, prev?.value ?? null),
  };
}

type YahooMeta = {
  symbol?: unknown;
  regularMarketTime?: unknown;
  regularMarketPrice?: unknown;
  regularMarketChangePercent?: unknown;
  regularMarketDayHigh?: unknown;
  regularMarketDayLow?: unknown;
  chartPreviousClose?: unknown;
};

function stamp(seconds: unknown): { date: string | null; time: string | null } {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) {
    return { date: null, time: null };
  }
  const iso = new Date(seconds * 1000).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 19) };
}

/**
 * Ответ открытой службы графиков Yahoo (`/v8/finance/chart/<символ>`) →
 * карточка. Отсюда приходит внутридневная цена, ход за день, размах и открытие
 * — то, чего дневной ряд FRED не содержит вовсе.
 *
 * Служба обязана подтвердить, о каком символе отвечает: иначе опечатка в
 * реестре тихо повесила бы на карточку чужой инструмент (тот же охранник, что
 * заголовок ряда у FRED и поле `symbol` у металлов).
 */
export function parseYahooChart(symbol: string, body: string): MarketQuote | null {
  const inst = BY_SYMBOL.get(symbol);
  const feed = inst ? feedOf(inst, "yahoo") : null;
  if (!inst || !feed) return null;

  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return null;
  }
  const chart = (raw as { chart?: { result?: unknown; error?: unknown } })?.chart;
  if (!chart || chart.error) return null;
  const result = Array.isArray(chart.result) ? chart.result[0] : null;
  if (!result) return null;

  const meta = (result as { meta?: YahooMeta })?.meta;
  if (!meta) return null;
  if (typeof meta.symbol === "string" && meta.symbol !== feed.sourceSymbol) return null;

  const last = num(meta.regularMarketPrice);
  if (last === null || last <= 0) return null;

  // Открытие сессии лежит не в `meta`, а в свече дневного ряда.
  const candle = (result as { indicators?: { quote?: Array<{ open?: unknown }> } })?.indicators
    ?.quote?.[0];
  const open = num(Array.isArray(candle?.open) ? candle?.open[0] : candle?.open);

  return {
    ...quoteBase(inst, feed),
    ...stamp(meta.regularMarketTime),
    open,
    high: num(meta.regularMarketDayHigh),
    low: num(meta.regularMarketDayLow),
    last,
    changePct: num(meta.regularMarketChangePercent) ?? movePct(last, num(meta.chartPreviousClose)),
  };
}

/**
 * Ответ api.gold-api.com (`/price/<металл>`) → карточка металла.
 *
 * Служба отдаёт только цену и свой штамп времени. Хода за день в ответе нет, и
 * карточка остаётся без процента: посчитать его можно было бы лишь по нашему
 * прежнему снимку, то есть выдать своё вычисление за факт источника.
 *
 * Валюта проверяется: в ответе есть поле `currency`, и цена в евро под
 * подписью «$» была бы хуже отсутствующей карточки.
 */
export function parseMetalPrice(symbol: string, body: string): MarketQuote | null {
  const inst = BY_SYMBOL.get(symbol);
  const feed = inst ? feedOf(inst, "metal") : null;
  if (!inst || !feed) return null;

  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return null;
  }
  const d = raw as { symbol?: unknown; price?: unknown; currency?: unknown; updatedAt?: unknown };
  if (typeof d.symbol !== "string" || d.symbol.toUpperCase() !== feed.sourceSymbol) return null;
  if (typeof d.currency === "string" && d.currency.toUpperCase() !== "USD") return null;
  const last = num(d.price);
  if (last === null || last <= 0) return null;

  const at = typeof d.updatedAt === "string" ? Date.parse(d.updatedAt) : NaN;
  const iso = Number.isFinite(at) ? new Date(at).toISOString() : null;

  return {
    ...quoteBase(inst, feed),
    date: iso ? iso.slice(0, 10) : null,
    time: iso ? iso.slice(11, 19) : null,
    open: null,
    high: null,
    low: null,
    last,
    changePct: null,
  };
}

/** Адреса источников. Ключ сети переопределять незачем: все три открытые. */
const SOURCE_URL: Record<MarketSource, (feed: MarketFeed) => string> = {
  yahoo: (f) =>
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(f.sourceSymbol)}?range=5d&interval=1d`,
  fred: (f) => `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(f.sourceSymbol)}`,
  metal: (f) => `https://api.gold-api.com/price/${encodeURIComponent(f.sourceSymbol)}`,
};

const SOURCE_PARSE: Record<MarketSource, (symbol: string, body: string) => MarketQuote | null> = {
  yahoo: parseYahooChart,
  fred: parseFredCsv,
  metal: parseMetalPrice,
};

/**
 * Подпись клиента — своя, честная, у **всех** источников, и это живой замер, а
 * не вежливость. 19 декабря 2026, по восемь запросов на вариант с паузой 1,2 с:
 * Yahoo отвечает нашей подписи 8 из 8 и короткой `Mozilla/5.0` 8 из 8, а
 * **длинной подписи Chrome — 0 из 8** (429 на каждый) и голому клиенту без
 * подписи тоже 0 из 8. То есть прикидываться браузером не только незачем — это
 * ровно то, за что он нас резал, и прежний «бюджет около котировки в полминуты»
 * (замер 18 ноября) мог быть этим же.
 *
 * FRED, наоборот, браузерной подписи не отвечает **вовсе**: его защита (Akamai)
 * такой запрос не отклоняет, а подвешивает — замер 21 ноября дал обрыв по сроку
 * на любом варианте с Chrome и ответ за 20–100 мс с любым другим. С 19 декабря
 * он отвечает 403 и нашей подписи; подпись оставлена прежней — честной.
 */
const SELF_UA = "trientes.org/1.0 (+https://trientes.org)";

const SOURCE_HEADERS: Record<MarketSource, Record<string, string>> = {
  yahoo: { accept: "application/json", "user-agent": SELF_UA },
  fred: { accept: "text/csv", "user-agent": SELF_UA },
  metal: { accept: "application/json", "user-agent": SELF_UA },
};
/**
 * Пауза перед следующим запросом к **тому же** источнику. У Yahoo она 1,2 с с
 * ноября: его бюджет переменчив, и залп из девяти запросов он когда-то резал
 * после четвёртого. У остальных пауза техническая — ноль означал бы обход всех
 * девяти карточек одним залпом.
 */
const SOURCE_GAP_MS: Record<MarketSource, number> = { yahoo: 1200, fred: 300, metal: 300 };
/** Столько отказов по частоте подряд означает «бюджет окна этого источника исчерпан». */
const THROTTLE_GIVE_UP = 3;

async function withTimeout<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await run(ctrl.signal);
  } finally {
    clearTimeout(timer);
  }
}

export type MarketFetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Что дал прогон: прошедшие котировки и то, о чём вообще спросили. */
export type MarketSweep = { quotes: MarketQuote[]; asked: string[] };

/**
 * Ответ на один запрос. «Срезано частотой» отделено от прочих неудач нарочно:
 * бюджет службы — свойство окна времени, а не инструмента, и после двух-трёх
 * таких ответов остальные запросы к **этому же** источнику — заведомые 429.
 */
type OneAnswer = { quote: MarketQuote } | { throttled: true } | { failed: true };

async function fetchOne(
  inst: MarketInstrument,
  feed: MarketFeed,
  timeoutMs: number,
  fetchImpl: MarketFetchLike,
): Promise<OneAnswer> {
  try {
    return await withTimeout(timeoutMs, async (signal) => {
      const res = await fetchImpl(SOURCE_URL[feed.source](feed), {
        headers: SOURCE_HEADERS[feed.source],
        cache: "no-store",
        signal,
      });
      if (res.status === 429) return { throttled: true };
      if (!res.ok) return { failed: true };
      const q = SOURCE_PARSE[feed.source](inst.symbol, await res.text());
      return q ? { quote: q } : { failed: true };
    });
  } catch {
    return { failed: true };
  }
}

/**
 * Карта спросов: символ → время нашего запроса о нём (ISO, по UTC). Это **наш**
 * факт, а не рынка, и очередь строится только по нему.
 */
export type MarketAskedAt = Record<string, string | undefined>;

/**
 * Порядок обхода: о чём дольше всех не спрашивали, о том спрашиваем первым;
 * о чём не спрашивали ни разу — впереди всех.
 *
 * Почему по спросу, а не по штампу котировки (так было до 18 ноября): штамп
 * `regularMarketTime` принадлежит рынку, и у рынка, который стоит закрытым или
 * торгуется в другие часы, он не двигается. Такой инструмент навсегда оставался
 * самым ветхим, навсегда стоял первым — а ограничитель Yahoo режет именно
 * **начало** обхода, и первый запрос почти всегда получает 429. Голодание
 * закрепляло себя: платина и палладий не снялись ни разу за сутки, хотя живой
 * запрос их отдаёт. Спрос учитывается и когда он кончился отказом, поэтому
 * очередь двигается в любом случае и жертвенный слот достаётся всем по разу.
 */
export function marketFetchOrder(asked: MarketAskedAt): MarketInstrument[] {
  return [...MARKET_INSTRUMENTS].sort((a, b) => {
    const x = asked[a.symbol];
    const y = asked[b.symbol];
    if (x === y) return 0;
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    return x < y ? -1 : 1;
  });
}

/**
 * Самая ветхая карточка табло — та котировка, которую дольше всех не
 * обновляли, со своим штампом. Это и есть здоровье источников: ветхая карточка
 * называет и инструмент, и того, кто его отдаёт, — отчёту этого хватает, чтобы
 * сказать, какая именно служба замолчала.
 *
 * `null` означает «возраст неизвестен», а не «ноль»: так читается и пустое
 * табло, и снимок прежней формы без штампов (он самоизлечивается первым же
 * слиянием). Карточка без штампа рядом со штампованными ветхую не прячет.
 */
export function stalestQuote(quotes: MarketQuote[]): { quote: MarketQuote; at: Date } | null {
  let found: { quote: MarketQuote; at: Date } | null = null;
  for (const q of quotes) {
    const at = q.gotAt ? Date.parse(q.gotAt) : NaN;
    if (!Number.isFinite(at)) continue;
    if (!found || at < found.at.getTime()) found = { quote: q, at: new Date(at) };
  }
  return found;
}

export function stalestQuoteAt(quotes: MarketQuote[]): Date | null {
  return stalestQuote(quotes)?.at ?? null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Всё табло. Пустой массив означает «источники нам отказали», а не «рынков
 * нет»: по нему `syncMarkets` оставляет прошлый снимок, и табло ветшает, а не
 * гаснет.
 *
 * Запросы идут **по одному с паузой** перед следующим к тому же источнику:
 * десять параллельных запросов к Yahoo прошли на четырёх инструментах из
 * десяти, остальные получили 429.
 *
 * Обход идёт **от самой ветхой карточки** (`marketFetchOrder`): под
 * ограничителем успевает пройти только первая горстка запросов, и обход от
 * начала списка означал бы, что хвост списка не обновляется никогда.
 *
 * Отказ по частоте прекращает обход **только того источника**, который отказал
 * (три подряд). До 21 ноября счёт был один на всё табло, потому что и источник
 * был один; теперь три отказа Yahoo не должны лишать табло металлов, за
 * которыми стоит совсем другая служба со своим бюджетом.
 *
 * Источники одного инструмента пробуются **по порядку и в одном проходе**:
 * отказал основной — тут же спрашиваем запасной, вместо того чтобы оставить
 * карточку ветхой до следующего часа. Спрос записывается один на инструмент:
 * очередь обхода меряет, когда мы спрашивали **про инструмент**, а не сколько
 * раз стучались в его источники.
 */
export async function fetchMarkets(
  order: MarketInstrument[] = MARKET_INSTRUMENTS,
  opts: { timeoutMs?: number; gapMs?: number; fetchImpl?: MarketFetchLike } = {},
): Promise<MarketSweep> {
  const { timeoutMs = 10000, gapMs, fetchImpl = fetch } = opts;
  const quotes: MarketQuote[] = [];
  const asked: string[] = [];
  const throttled = new Map<MarketSource, number>();
  const lastAt = new Map<MarketSource, number>();

  for (const inst of order) {
    let tried = false;

    for (const feed of inst.feeds) {
      if ((throttled.get(feed.source) ?? 0) >= THROTTLE_GIVE_UP) continue;

      const gap = gapMs ?? SOURCE_GAP_MS[feed.source];
      const since = lastAt.get(feed.source);
      if (gap > 0 && since !== undefined) {
        const wait = gap - (Date.now() - since);
        if (wait > 0) await sleep(wait);
      }

      const a = await fetchOne(inst, feed, timeoutMs, fetchImpl);
      lastAt.set(feed.source, Date.now());
      tried = true;

      if ("quote" in a) {
        quotes.push(a.quote);
        throttled.set(feed.source, 0);
        break;
      }
      if ("throttled" in a) throttled.set(feed.source, (throttled.get(feed.source) ?? 0) + 1);
    }

    // Спросили — значит очередь двигается, даже если все источники отказали.
    // Не спросили вовсе (все источники инструмента исчерпали бюджет) — спроса
    // нет, и в следующем проходе он снова первый.
    if (tried) asked.push(inst.symbol);
  }
  return { quotes, asked };
}
