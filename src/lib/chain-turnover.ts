/**
 * Оборот монеты в её собственной сети: сколько TAL за сутки сменило владельца.
 *
 * **Источник — события, а не транзакции.** Перевод бывает сделан не только
 * прямым вызовом: его делает мультиподпись, пакет `Utility`, расписание
 * `Scheduler`, любой палет через трейт валюты. Транзакция тогда называется
 * чужим именем, а движение денег всё равно оставляет событие
 * `Balances.Transfer`. Поэтому читаем события (`System.Events`) и разбираем их
 * по метаданным самого рантайма (`substrate-metadata.ts`) — иначе чужое
 * событие невозможно даже пропустить: длины оно не несёт.
 *
 * **Почему слушаем, а не считаем задним числом.** Узел `node.taler.uno`
 * хранит состояние **1001 блок — около ста минут** (замер двоичным поиском
 * 11.12.2026: глубже `state_getStorage` отвечает «State already discarded»).
 * Тела блоков доступны за всю историю, а события — нет. Значит сутки назад
 * оборот не прочитать ни одним запросом, и единственный честный путь —
 * читать новые блоки непрерывно и складывать прочитанное. Прогон ходит чаще,
 * чем раз в сто минут, и дыр не возникает.
 *
 * **Комиссии и выпуск оборотом не считаются:** плата за транзакцию — это
 * `Balances.Withdraw` плюс `Treasury.Deposit`, а не перевод между счетами.
 * Считаем ровно `Transfer`.
 */
import { parseMetadata, decodeFromHex, type Decoded, type Metadata } from "@/lib/substrate-metadata";

/** Ключ `System.Events` = twox128("System") ++ twox128("Events"). */
export const SYSTEM_EVENTS_KEY =
  "0x26aa394eea5630e07c48ae0c9558cef780d41e5e16056765bc8461851072c9d7";

/** Глубина хранения состояния у узла, замеренная живьём. Запас на отставание. */
export const STATE_DEPTH_BLOCKS = 1001;
/** Больше этого за один прогон не читаем: это сторож, а не норма. */
export const MAX_BLOCKS_PER_RUN = 900;

export type ChainTurnoverSlice = {
  fromBlock: number;
  toBlock: number;
  blocks: number;
  transfers: number;
  /** Сумма переводов в монете, десятичной записью. */
  coinVolume: string;
  /** Блоки, которые узел уже не отдал: их движение потеряно, и мы это знаем. */
  missed: number;
};

type Rpc = (method: string, params?: unknown[]) => Promise<unknown>;
type BatchRpc = (calls: [string, unknown[]][]) => Promise<unknown[]>;

/**
 * Пакетный JSON-RPC: сутки цепи это 14 400 блоков, и по одному запросу на блок
 * узел читался бы минутами. Живой замер 11.12.2026 — 600 блоков за 0,4 с.
 */
export function makeBatchRpc(url: string, timeoutMs = 25_000): { rpc: Rpc; batch: BatchRpc } {
  const send = async (payload: unknown) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`rpc ${res.status}`);
    return res.json();
  };
  const rpc: Rpc = async (method, params = []) => {
    const j = (await send({ jsonrpc: "2.0", id: 1, method, params })) as {
      result?: unknown;
      error?: { message?: string };
    };
    if (j.error) throw new Error(`${method}: ${j.error.message ?? "ошибка узла"}`);
    return j.result;
  };
  const batch: BatchRpc = async (calls) => {
    if (calls.length === 0) return [];
    const j = (await send(
      calls.map(([method, params], id) => ({ jsonrpc: "2.0", id, method, params })),
    )) as { id: number; result?: unknown; error?: unknown }[];
    if (!Array.isArray(j)) throw new Error("узел не принимает пакетные запросы");
    const out = new Array<unknown>(calls.length);
    for (const row of j) out[row.id] = row.error ? null : row.result;
    return out;
  };
  return { rpc, batch };
}

/** Сумма переводов в одном блоке. Чужие события пропускаем по их форме. */
export function sumTransfers(meta: Metadata, eventsHex: string): { total: bigint; count: number } {
  const system = meta.pallets.find((p) => p.name === "System");
  const eventsType = system?.storage.get("Events");
  if (eventsType == null) throw new Error("в метаданных нет System.Events");
  const records = decodeFromHex(meta, eventsType, eventsHex) as Decoded[];
  let total = BigInt(0);
  let count = 0;
  for (const rec of records) {
    const event = (rec as Record<string, Decoded>)?.event as
      | { __variant: string; fields: Record<string, Decoded> }
      | undefined;
    if (!event || event.__variant !== "Balances") continue;
    const inner = event.fields["0"] as { __variant: string; fields: Record<string, Decoded> };
    if (!inner || inner.__variant !== "Transfer") continue;
    const amount = inner.fields.amount;
    if (typeof amount !== "bigint") continue;
    total += amount;
    count += 1;
  }
  return { total, count };
}

/** Десятичная запись суммы в монете: двоичная дробь тут потеряла бы хвост. */
export function coinAmount(raw: bigint, decimals: number): string {
  const neg = raw < BigInt(0);
  const digits = (neg ? -raw : raw).toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const frac = decimals > 0 ? digits.slice(digits.length - decimals).replace(/0+$/, "") : "";
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

/**
 * Прочитать блоки от `afterBlock` (не включая) до головы. Первый прогон
 * начинает с того, что узел ещё помнит: глубже событий просто нет.
 */
export async function readChainTurnover(opts: {
  rpcUrl: string;
  decimals: number;
  afterBlock: number | null;
  /** Метаданные читаем раз в прогон: они меняются только с рантаймом. */
  metadataHex?: string;
}): Promise<ChainTurnoverSlice & { metadataHex: string }> {
  const { rpc, batch } = makeBatchRpc(opts.rpcUrl);
  const header = (await rpc("chain_getHeader")) as { number: string };
  const head = parseInt(header.number, 16);

  const metadataHex = opts.metadataHex ?? ((await rpc("state_getMetadata")) as string);
  const meta = parseMetadata(metadataHex);

  // Глубже сохранённого состояния начинать бессмысленно: узел его не отдаст.
  const earliest = head - STATE_DEPTH_BLOCKS + 2;
  let from = opts.afterBlock == null ? earliest : opts.afterBlock + 1;
  let missed = 0;
  if (from < earliest) {
    missed = earliest - from;
    from = earliest;
  }
  if (from > head) {
    return { fromBlock: head, toBlock: head, blocks: 0, transfers: 0, coinVolume: "0", missed, metadataHex };
  }
  const to = Math.min(head, from + MAX_BLOCKS_PER_RUN - 1);
  if (to < head) missed += 0; // хвост догонит следующий прогон, это не потеря

  let total = BigInt(0);
  let transfers = 0;
  let blocks = 0;
  const STEP = 100;
  for (let start = from; start <= to; start += STEP) {
    const size = Math.min(STEP, to - start + 1);
    const nums = Array.from({ length: size }, (_, k) => start + k);
    const hashes = (await batch(nums.map((n) => ["chain_getBlockHash", [n]]))) as (string | null)[];
    const live = hashes.filter((h): h is string => typeof h === "string");
    const raws = (await batch(live.map((h) => ["state_getStorage", [SYSTEM_EVENTS_KEY, h]]))) as (
      | string
      | null
    )[];
    for (const raw of raws) {
      blocks += 1;
      if (!raw) {
        // Состояние этого блока узел уже забыл — молчать об этом нельзя.
        missed += 1;
        continue;
      }
      const { total: sum, count } = sumTransfers(meta, raw);
      total += sum;
      transfers += count;
    }
    missed += size - live.length;
  }

  return {
    fromBlock: from,
    toBlock: to,
    blocks,
    transfers,
    coinVolume: coinAmount(total, opts.decimals),
    missed,
    metadataHex,
  };
}
