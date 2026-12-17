/**
 * Чтение нашего собственного обмена — пятая семья сетей в карточках монет.
 *
 * Обмен живёт не в сети монеты, а в отдельной сети Trientes (узлы rpc1/rpc2):
 * там палета swap держит реестр тикеров, монет и пар, а рантайм отвечает на
 * `SwapApi`. Читаем обычным HTTP JSON-RPC через `state_call`, как слайсы S и T
 * читают Substrate: декодера метаданных в проекте нет и не заводится.
 *
 * Что именно сеть считает ценой. `SwapApi_quote(from, to, amount)` возвращает
 * пять нужных нам чисел: цену пары (FixedU128, целая котировка за целую базу),
 * валовую выдачу, наценку, комиссию сети и чистую выдачу. Цена — до вычетов, и
 * в ней нет постоянной комиссии сети, поэтому на малых суммах она не врёт.
 * Сверено живым прогоном 2026-11-11: пара BTC/USDT дала 74 419 при 74 346 у
 * фида. Чисел в ответе бывает и больше — рантайм дописывает поля в конец, см.
 * `decodeQuote`.
 *
 * Два направления дают разные числа — это спрос и предложение маркет-мейкера,
 * а не сбой: цену берём серединой и отказываемся, когда спред шире разумного.
 * Объём торгов сеть не публикует вовсе — ни за сутки, ни за всё время; поле
 * объёма остаётся пустым, а не нулевым.
 */

export const TRIENTES_DEX_RPC = process.env.TRIENTES_DEX_RPC ?? "https://rpc2.trientes.com";

/** Шире этого расхождения двух направлений цена не считается ценой. */
export const MAX_SPREAD_PCT = 10;
/**
 * Размеры пробной заявки, целых единиц, в порядке попытки. У каждой пары свои
 * границы заявки, и одна целая единица в них не всегда попадает: одна USDT
 * меньше минимума заявки в эфире, десять TAL больше максимума. Цена от размера
 * не зависит — сеть отдаёт её тем же числом на любой принятой сумме, — поэтому
 * берём первый принятый размер, а не средний.
 */
export const PROBE_WHOLE = [1, 10, 100, 0.1, 0.01, 1000, 0.001] as const;

export type DexReadError =
  | "rpc_unreachable"
  | "rpc_error"
  | "registry_unreadable"
  /**
   * Котировка пришла, а разобрать её нельзя. Отдельный код от
   * `registry_unreadable`: 25 ноября реестр читался прекрасно, а молчала
   * именно котировка — и час ушёл на то, что в логе стояло слово «реестр».
   */
  | "quote_unreadable"
  | "pair_not_found"
  /**
   * Монета в реестре есть, но обмен закрыл её саму (`coin.open = false`): в
   * сети монеты не принимает ввод и не делает выплат. Тикер при этом открыт, и
   * внутри обмена актив живёт обёрткой в сети Trientes — но настоящую монету
   * ни внести, ни вывести нельзя, то есть рынка этой монеты нет.
   *
   * Отдельный код от `pair_not_found`, и разница не косметическая: «монеты у
   * нас нет» — норма для большинства карточек, а «монету закрыли» означает,
   * что рынок был и пропал, то есть цена в карточке больше не подтверждается
   * никем. Живой случай 10 декабря: TAL закрыт на обмене, прогон считал это
   * нормой и молчал, цена карточки простояла двенадцать часов, и беду заметил
   * только ночной отчёт по ветхой строке рынка.
   */
  | "coin_closed"
  /**
   * Обмен закрыл **тикер**, то есть сам актив (`ticker.open = false`): его не
   * торгуют ни в какой сети и ни в какой обёртке.
   *
   * Отдельный код от `coin_closed`, и разбор 11 декабря показал, что разница
   * настоящая: у TAL закрыта монета (байт 819 реестра, блок 916112), а тикер
   * открыт — на странице обмена актив по-прежнему торгуется обёрткой `tTAL` в
   * сети Trientes по 11 641,8 USDT. Один код на два выключателя говорил бы
   * про TAL то, что верно только для EURE (там закрыты оба).
   */
  | "asset_closed"
  | "quote_refused"
  | "spread_too_wide";

export type DexTicker = {
  id: number;
  symbol: string;
  decimals: number;
  open: boolean;
  markupPpm: number;
};

export type DexCoin = {
  id: number;
  ticker: number;
  symbol: string;
  decimals: number;
  open: boolean;
};

export type DexPair = { base: number; quote: number };

export type DexRegistry = {
  tickers: DexTicker[];
  coins: DexCoin[];
  pairs: DexPair[];
};

/** Пять чисел одной котировки, в наименьших единицах монет. */
export type DexQuote = {
  /** Цена пары: целая котировка за целую базу, FixedU128 (внутреннее × 10^18). */
  price: bigint;
  gross: bigint;
  markupFee: bigint;
  networkFee: bigint;
  net: bigint;
};

/* ─── разбор SCALE ───────────────────────────────────────────────────────── */

export function hexToBytes(hex: string): number[] {
  const s = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (s.length % 2 !== 0) throw new Error("odd hex");
  const out: number[] = [];
  for (let i = 0; i < s.length; i += 2) out.push(parseInt(s.slice(i, i + 2), 16));
  return out;
}

/** Компакт одного байта: длины реестров и имён у этой сети короткие. */
function compactSmall(b: number[], at: number): number {
  if ((b[at] & 0b11) !== 0) throw new Error("compact too long");
  return b[at] >> 2;
}

function u32le(b: number[], at: number): number {
  return (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
}

function u128le(b: number[], at: number): bigint {
  let v = BigInt(0);
  for (let i = 15; i >= 0; i--) v = (v << BigInt(8)) | BigInt(b[at + i] ?? 0);
  return v;
}

/** `SwapApi_tickers`: id, символ, знаки, открыт, наценка в ppm. */
export function decodeTickers(hex: string): DexTicker[] {
  const b = hexToBytes(hex);
  const n = compactSmall(b, 0);
  let i = 1;
  const out: DexTicker[] = [];
  for (let k = 0; k < n; k++) {
    const id = b[i++];
    const len = compactSmall(b, i++);
    const symbol = String.fromCharCode(...b.slice(i, i + len));
    i += len;
    const decimals = b[i++];
    const open = b[i++] === 1;
    const markupPpm = u32le(b, i);
    i += 4;
    if (!symbol || !/^[A-Z0-9]{2,10}$/.test(symbol)) throw new Error(`ticker ${id}: bad symbol`);
    out.push({ id, symbol, decimals, open, markupPpm });
  }
  if (i !== b.length) throw new Error("tickers: trailing bytes");
  return out;
}

/** `SwapApi_pairs`: пары тикеров в той ориентации, в которой их котирует сеть. */
export function decodePairs(hex: string): DexPair[] {
  const b = hexToBytes(hex);
  const n = compactSmall(b, 0);
  if (b.length !== 1 + n * 2) throw new Error("pairs: unexpected length");
  const out: DexPair[] = [];
  for (let k = 0; k < n; k++) out.push({ base: b[1 + k * 2], quote: b[2 + k * 2] });
  return out;
}

/** Хвост записи монеты: тикер, знаки, открыт и два числа границ заявки. */
const COIN_TAIL = 3 + 16 + 16;
/** Наибольшие осмысленные знаки монеты: у живых сетей 0…18. */
const COIN_DECIMALS_MAX = 36;

/**
 * Начало записи монеты: номер, число сети, признак моста и его имя латиницей
 * («BtcBridgeMainnet», «EthBridgeBnb», «TronBridge»). Это единственная часть
 * записи с собственной формой — дальше идёт то, что у каждого моста своё.
 */
function coinNameLen(b: number[], at: number): number | null {
  if (b[at + 5] !== 1) return null;
  if (b[at + 6] === undefined || (b[at + 6] & 0b11) !== 0) return null;
  const len = b[at + 6] >> 2;
  if (len < 3 || len > 32) return null;
  for (let i = 0; i < len; i++) {
    const ch = b[at + 7 + i];
    if (ch === undefined) return null;
    const letter = (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122);
    if (!letter) return null;
  }
  return len;
}

/**
 * Хвост записи: тикер, знаки и признак «открыта». Null, когда прочитанное
 * хвостом быть не может — тикера нет в реестре, знаков больше, чем бывает у
 * живых сетей, признак не 0 и не 1.
 *
 * `strict` добавляет к этому границы заявки (нижняя больше нуля, верхняя больше
 * нижней). Это не свойство данных, а **способ выбрать разбивку**: нулевой кусок
 * встречается внутри адреса токена, и строгие границы отличают настоящий хвост
 * от такого куска. У самих данных нулевые границы законны — так выглядит монета,
 * которую на обмене завели и ещё не настроили (живой случай 16 декабря: XMR), —
 * поэтому там, где разбивка однозначна, границы не проверяются вовсе.
 */
function coinTail(
  b: number[],
  at: number,
  byId: Map<number, DexTicker>,
  strict: boolean,
): DexCoin | null {
  const t = byId.get(b[at]);
  if (!t) return null;
  const decimals = b[at + 1];
  if (decimals === undefined || decimals > COIN_DECIMALS_MAX) return null;
  if (b[at + 2] === undefined || b[at + 2] > 1) return null;
  if (strict) {
    const min = u128le(b, at + 3);
    const max = u128le(b, at + 19);
    if (min <= BigInt(0) || max <= min) return null;
  }
  return { id: -1, ticker: t.id, symbol: t.symbol, decimals, open: b[at + 2] === 1 };
}

/**
 * `SwapApi_coins`: монета на сети. Запись переменной длины — мост, его сеть и
 * адрес токена пишутся по-разному у каждой семьи, — а декодера метаданных у нас
 * нет. Поэтому запись опознаётся по своему началу: номер, число сети, признак
 * моста и имя моста латиницей. Записи идут подряд, значит хвост каждой — это
 * тридцать пять байт перед началом следующей (у последней — перед концом
 * ответа), и его остаётся сверить с реестром тикеров, а не искать.
 *
 * Прежний разбор искал хвост перебором и опирался на две догадки, которые живая
 * сеть опровергла 2026-11-13: что знаки монеты равны знакам её тикера (у USDT и
 * USDC на сети BNB их восемнадцать против шести) и что следом идёт монета с
 * номером на единицу больше (новые монеты получили номера 34 и 35 после 16).
 * Обе догадки стоили пяти дней без цены у карточки Taler.
 *
 * Начала и задают разбивку: во всяком живом снимке сети их ровно столько,
 * сколько монет объявил ответ, и тогда хвост остаётся прочитать. Ложное начало
 * внутри чужого адреса возможно — на этот случай ниже перебор с возвратом, где
 * настоящий хвост от нулей внутри адреса отличают строгие границы заявки.
 *
 * Строгость эта принадлежит **выбору**, а не данным, и 16 декабря разница
 * стоила суток: на обмене завели XMR — закрытым и без границ, — строгий
 * охранник отверг его хвост, разбивка не сложилась, и `registry_unreadable`
 * отнял цену у всех пятидесяти пяти карточек разом. Разбивка при этом была
 * однозначна с самого начала.
 *
 * Не сложилась ни одна — `registry_unreadable`, и ни одного числа: выдуманная
 * цена хуже отсутствующей.
 */
export function decodeCoins(hex: string, tickers: DexTicker[]): DexCoin[] {
  const b = hexToBytes(hex);
  const byId = new Map(tickers.map((t) => [t.id, t]));
  const count = compactSmall(b, 0);
  if (count === 0) {
    if (b.length !== 1) throw new Error("coins: trailing bytes");
    return [];
  }

  /** Начала записей по возрастанию: кандидаты, из которых выбирается разбивка. */
  const starts: number[] = [];
  for (let q = 1; q + 7 + COIN_TAIL <= b.length; q++) {
    const len = coinNameLen(b, q);
    if (len !== null && q + 7 + len + COIN_TAIL <= b.length) starts.push(q);
  }
  if (starts[0] !== 1) throw new Error("coins: no segmentation");

  // Кандидатов ровно столько, сколько монет объявил ответ, — разбивка этим и
  // определена, и хвост остаётся прочитать, а не выбрать. Так выглядит каждый
  // живой снимок сети; перебор ниже существует на случай ложного начала внутри
  // адреса токена, которого живьём не случалось ни разу.
  if (starts.length === count) {
    const ends = [...starts.slice(1), b.length];
    const out: DexCoin[] = [];
    for (let k = 0; k < count; k++) {
      const len = coinNameLen(b, starts[k]);
      if (len === null) throw new Error("coins: no segmentation");
      if (ends[k] < starts[k] + 7 + len + COIN_TAIL) throw new Error("coins: no segmentation");
      const tail = coinTail(b, ends[k] - COIN_TAIL, byId, false);
      if (!tail) throw new Error("coins: tail mismatch");
      out.push({ ...tail, id: b[starts[k]] });
    }
    return out;
  }

  // Кандидатов больше, чем монет: одно из начал ложное. Разбивка выбирается с
  // возвратом, и строгие границы заявки — единственное, чем настоящий хвост
  // отличается от нулей внутри адреса.
  const nextAt = new Map(starts.map((q, i) => [q, i]));
  const chosen: DexCoin[] = [];
  const walk = (k: number, at: number): boolean => {
    const len = coinNameLen(b, at);
    if (len === null) return false;
    const least = at + 7 + len + COIN_TAIL;
    const last = k + 1 === count;
    const from = nextAt.get(at);
    if (from === undefined) return false;
    for (const end of last ? [b.length] : starts.slice(from + 1)) {
      if (end < least) continue;
      const tail = coinTail(b, end - COIN_TAIL, byId, true);
      if (!tail) continue;
      chosen.push({ ...tail, id: b[at] });
      if (last || walk(k + 1, end)) return true;
      chosen.pop();
    }
    return false;
  };

  if (!walk(0, 1)) throw new Error("coins: no segmentation");
  return chosen;
}

/** Пять чисел котировки — меньше рантайм не отдавал никогда. */
const QUOTE_FIELDS = 5;

/**
 * `SwapApi_quote`: Ok — числа котировки, Err — вариант отказа рантайма.
 *
 * Чисел может быть **больше пяти**: 23 ноября рантайм обмена (spec 33) дописал
 * шестое — постоянное для монеты на входе, похожее на входящую комиссию сети.
 * Прежний разбор требовал ровно пять, отвергал весь ответ, и цена Taler в
 * карточке встала на двое суток. Поэтому лишние числа в конце пропускаются.
 *
 * Пропускать их безопасно только пока первые пять стоят на своих местах, и
 * проверяется это не длиной ответа, а арифметикой: чистая выдача равна валовой
 * без наценки и комиссии. Вставленное поле сдвинуло бы всё, арифметика не
 * сойдётся — и тогда отказ, а не числа с чужих мест (тот же охранник, что
 * `transactionVersion` у комиссии перевода в слайсе T).
 */
export function decodeQuote(hex: string): DexQuote | { error: "quote_refused"; variant: number } {
  const b = hexToBytes(hex);
  if (b[0] === 1) return { error: "quote_refused", variant: b[1] ?? -1 };
  const payload = b.length - 1;
  if (b[0] !== 0 || payload % 16 !== 0 || payload / 16 < QUOTE_FIELDS) {
    throw new Error("quote: unexpected shape");
  }
  const q: DexQuote = {
    price: u128le(b, 1),
    gross: u128le(b, 17),
    markupFee: u128le(b, 33),
    networkFee: u128le(b, 49),
    net: u128le(b, 65),
  };
  if (q.net !== q.gross - q.markupFee - q.networkFee) {
    throw new Error("quote: fields moved");
  }
  return q;
}

/* ─── сеть ───────────────────────────────────────────────────────────────── */

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

async function stateCall(
  method: string,
  argsHex: string,
  fetchImpl: FetchLike,
): Promise<{ hex: string } | { error: DexReadError }> {
  let res: Response;
  try {
    res = await fetchImpl(TRIENTES_DEX_RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "state_call", params: [method, argsHex] }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return { error: "rpc_unreachable" };
  }
  // 4xx — ответ узла и он повторится, 5xx и 429 — связь: та же классификация,
  // что у семьи Bitcoin (слайс Y).
  if (!res.ok) return { error: res.status >= 500 || res.status === 429 ? "rpc_unreachable" : "rpc_error" };
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { error: "rpc_error" };
  }
  const r = body as { result?: unknown; error?: unknown };
  if (r.error || typeof r.result !== "string") return { error: "rpc_error" };
  return { hex: r.result };
}

/** Реестр обмена: тикеры, монеты и пары одним чтением. */
export async function readSwapRegistry(
  fetchImpl: FetchLike = fetch,
): Promise<DexRegistry | { error: DexReadError }> {
  const [t, c, p] = await Promise.all([
    stateCall("SwapApi_tickers", "0x", fetchImpl),
    stateCall("SwapApi_coins", "0x", fetchImpl),
    stateCall("SwapApi_pairs", "0x", fetchImpl),
  ]);
  for (const r of [t, c, p]) if ("error" in r) return { error: r.error };
  try {
    const tickers = decodeTickers((t as { hex: string }).hex);
    return {
      tickers,
      coins: decodeCoins((c as { hex: string }).hex, tickers),
      pairs: decodePairs((p as { hex: string }).hex),
    };
  } catch {
    return { error: "registry_unreadable" };
  }
}

function argsHex(from: number, to: number, amount: bigint): string {
  let h = "0x" + from.toString(16).padStart(2, "0") + to.toString(16).padStart(2, "0");
  for (let i = 0; i < 16; i++) h += Number((amount >> BigInt(8 * i)) & BigInt(0xff)).toString(16).padStart(2, "0");
  return h;
}

export async function quoteCoins(
  from: number,
  to: number,
  amount: bigint,
  fetchImpl: FetchLike = fetch,
): Promise<DexQuote | { error: DexReadError }> {
  const r = await stateCall("SwapApi_quote", argsHex(from, to, amount), fetchImpl);
  if ("error" in r) return { error: r.error };
  try {
    const q = decodeQuote(r.hex);
    if ("error" in q) return { error: "quote_refused" };
    return q;
  } catch {
    return { error: "quote_unreadable" };
  }
}

/* ─── цена пары ──────────────────────────────────────────────────────────── */

/**
 * Котировка на первом размере заявки, который сеть приняла. Отказ рантайма по
 * границам заявки — не сбой чтения, а «спроси другую сумму»; настоящий сбой
 * связи прекращает перебор сразу, чтобы не бить по узлу семь раз подряд.
 */
async function quoteProbe(
  from: DexCoin,
  to: DexCoin,
  fetchImpl: FetchLike,
): Promise<DexQuote | { error: DexReadError }> {
  let last: DexReadError = "quote_refused";
  for (const whole of PROBE_WHOLE) {
    const amount = BigInt(Math.round(whole * 10 ** from.decimals));
    if (amount <= BigInt(0)) continue;
    const q = await quoteCoins(from.id, to.id, amount, fetchImpl);
    if (!("error" in q)) return q;
    if (q.error !== "quote_refused") return q;
    last = q.error;
  }
  return { error: last };
}

export type DexPrice = {
  /** Пара так, как её ориентирует сеть: «TAL/USDT». */
  pair: string;
  base: string;
  quote: string;
  /** Середина спроса и предложения, целая котировка за целую базу. */
  price: number;
  /** Что дают за базу и что за неё просят — два направления одной пары. */
  bid: number;
  ask: number;
  spreadPct: number;
  /** Наценка пары, доли процента: сумма наценок двух тикеров. */
  markupPct: number;
};

/**
 * Открыт ли тикер монеты. Тикера может не быть в реестре только при сбое
 * разбора — тогда считаем закрытым: цену по активу, которого обмен не
 * называет, публиковать нельзя.
 */
export function tickerOpen(registry: DexRegistry, coin: DexCoin): boolean {
  return registry.tickers.find((t) => t.id === coin.ticker)?.open ?? false;
}

const fixed = (v: bigint): number => Number(v) / 1e18;

/**
 * Цена пары base/quote по двум направлениям. Отдельная функция, потому что
 * одного направления мало: маркет-мейкер держит разные спрос и предложение, и
 * взять одно за «цену» значило бы показать его сторону сделки.
 */
export async function readPairPrice(
  registry: DexRegistry,
  baseSymbol: string,
  quoteSymbol: string,
  fetchImpl: FetchLike = fetch,
): Promise<DexPrice | { error: DexReadError }> {
  // Закрытое отличаем от отсутствующего: «выключили» и «такого у нас нет» —
  // разные ответы обмена, и первый обязан быть слышен. Выключателей при этом
  // два, и тикер старше монеты: закрытый тикер означает, что актив не торгуют
  // вовсе, а закрытая монета — что торгуют, но не её (см. `asset_closed`).
  const base = registry.coins.find((c) => c.symbol === baseSymbol.toUpperCase());
  const quote = registry.coins.find((c) => c.symbol === quoteSymbol.toUpperCase());
  if (!base || !quote) return { error: "pair_not_found" };
  if (!tickerOpen(registry, base) || !tickerOpen(registry, quote)) return { error: "asset_closed" };
  if (!base.open || !quote.open) return { error: "coin_closed" };
  const pair = registry.pairs.find(
    (p) =>
      (p.base === base.ticker && p.quote === quote.ticker) ||
      (p.base === quote.ticker && p.quote === base.ticker),
  );
  if (!pair) return { error: "pair_not_found" };

  const sell = await quoteProbe(base, quote, fetchImpl);
  if ("error" in sell) return { error: sell.error };
  const buy = await quoteProbe(quote, base, fetchImpl);
  if ("error" in buy) return { error: buy.error };

  // Оба направления сеть называет ценой ПАРЫ, а не направления сделки: число
  // в обоих случаях — котировка за базу. Поэтому их можно сравнивать прямо.
  const bid = fixed(sell.price);
  const ask = fixed(buy.price);
  if (!(bid > 0) || !(ask > 0)) return { error: "quote_refused" };
  const price = (bid + ask) / 2;
  const spreadPct = (Math.abs(ask - bid) / price) * 100;
  if (spreadPct > MAX_SPREAD_PCT) return { error: "spread_too_wide" };

  const markup = (t: number) => registry.tickers.find((x) => x.id === t)?.markupPpm ?? 0;
  return {
    pair: `${base.symbol}/${quote.symbol}`,
    base: base.symbol,
    quote: quote.symbol,
    price,
    bid,
    ask,
    spreadPct,
    markupPct: (markup(base.ticker) + markup(quote.ticker)) / 10_000,
  };
}
