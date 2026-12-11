/**
 * Прогон оборота в сети: читает новые блоки и складывает прочитанное.
 *
 * Ходит чаще, чем узел забывает состояние (около ста минут — замер в
 * `chain-turnover.ts`), иначе в сутках появились бы дыры, о которых мы бы даже
 * не узнали. Пропущенные блоки всё равно считаются числом: «не видели» и
 * «движения не было» — разные утверждения.
 */
import { prisma } from "@/lib/prisma";
import { resolveSubstrateChain } from "@/lib/substrate-chains";
import { readChainTurnover } from "@/lib/chain-turnover";

/** Сети, у которых считаем оборот. Пока одна: своя. */
export const TURNOVER_CHAINS = ["taler"] as const;

/** Куски старше этого не нужны: суточное окно их не читает. */
const KEEP_DAYS = 30;

export type TurnoverRunStats = {
  chain: string;
  blocks: number;
  transfers: number;
  coinVolume: string;
  missed: number;
  error?: string;
};

export async function runChainTurnover(): Promise<TurnoverRunStats[]> {
  const out: TurnoverRunStats[] = [];
  for (const key of TURNOVER_CHAINS) {
    const chain = resolveSubstrateChain(key);
    if (!chain) {
      out.push({ chain: key, blocks: 0, transfers: 0, coinVolume: "0", missed: 0, error: "no_chain" });
      continue;
    }
    try {
      const last = await prisma.chainTurnoverSlice.findFirst({
        where: { chainKey: key },
        orderBy: { toBlock: "desc" },
        select: { toBlock: true },
      });
      const decimals = await readDecimals(chain.defaultRpcUrl);
      const slice = await readChainTurnover({
        rpcUrl: chain.defaultRpcUrl,
        decimals,
        afterBlock: last?.toBlock ?? null,
      });
      if (slice.blocks > 0) {
        await prisma.chainTurnoverSlice.upsert({
          where: { chainKey_toBlock: { chainKey: key, toBlock: slice.toBlock } },
          create: {
            chainKey: key,
            fromBlock: slice.fromBlock,
            toBlock: slice.toBlock,
            blocks: slice.blocks,
            transfers: slice.transfers,
            coinVolume: slice.coinVolume,
            missed: slice.missed,
          },
          update: {
            fromBlock: slice.fromBlock,
            blocks: slice.blocks,
            transfers: slice.transfers,
            coinVolume: slice.coinVolume,
            missed: slice.missed,
          },
        });
      }
      await prisma.chainTurnoverSlice.deleteMany({
        where: { chainKey: key, at: { lt: new Date(Date.now() - KEEP_DAYS * 86400_000) } },
      });
      out.push({
        chain: key,
        blocks: slice.blocks,
        transfers: slice.transfers,
        coinVolume: slice.coinVolume,
        missed: slice.missed,
      });
    } catch (e) {
      out.push({
        chain: key,
        blocks: 0,
        transfers: 0,
        coinVolume: "0",
        missed: 0,
        error: e instanceof Error ? e.message.slice(0, 120) : "unknown",
      });
    }
  }
  return out;
}

/** Знаки монеты называет сам узел — своего числа тут не подставляем. */
async function readDecimals(rpcUrl: string): Promise<number> {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "system_properties", params: [] }),
    signal: AbortSignal.timeout(15_000),
  });
  const j = (await res.json()) as { result?: { tokenDecimals?: number | number[] } };
  const d = j.result?.tokenDecimals;
  const value = Array.isArray(d) ? d[0] : d;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error("узел не назвал знаки монеты");
  }
  return value;
}
