// Сети, остаток которых сервис учёта умеет прочитать по адресу кошелька (слайс KL).
//
// Адреса узлов — те же, что сайт закрепил живыми запросами (src/lib/*-chains.ts), но копией:
// сервис учёта — отдельный продукт. Переопределение узла — `BOOKS_CHAIN_<KEY>` в его `.env`.
// Polkadot и Kusama читаются с Asset Hub: балансы счетов переехали туда с релейной сети.

export type ChainFamily = "bitcoin" | "evm" | "cosmos" | "substrate";
export type ChainNet =
  | { key: string; family: "bitcoin"; transport: "esplora" | "blockcypher"; url: string }
  | { key: string; family: "evm"; url: string; chainId: number }
  | { key: string; family: "cosmos"; url: string; denom: string }
  | { key: string; family: "substrate"; url: string; ss58: number };

const BTC = (key: string, transport: "esplora" | "blockcypher", url: string): ChainNet => ({ key, family: "bitcoin", transport, url });
const EVM = (key: string, url: string, chainId: number): ChainNet => ({ key, family: "evm", url, chainId });
const COS = (key: string, url: string, denom: string): ChainNet => ({ key, family: "cosmos", url, denom });
const SUB = (key: string, url: string, ss58: number): ChainNet => ({ key, family: "substrate", url, ss58 });

export const CHAIN_NETS: readonly ChainNet[] = [
  BTC("bitcoin", "esplora", "https://mempool.space/api"),
  BTC("litecoin", "blockcypher", "https://api.blockcypher.com/v1/ltc/main"),
  BTC("dogecoin", "blockcypher", "https://api.blockcypher.com/v1/doge/main"),
  BTC("dash", "blockcypher", "https://api.blockcypher.com/v1/dash/main"),
  EVM("ethereum", "https://ethereum-rpc.publicnode.com", 1),
  EVM("bsc", "https://bsc-dataseed.bnbchain.org", 56),
  EVM("polygon", "https://polygon-bor-rpc.publicnode.com", 137),
  EVM("arbitrum", "https://arbitrum-one-rpc.publicnode.com", 42161),
  EVM("optimism", "https://optimism-rpc.publicnode.com", 10),
  EVM("base", "https://base-rpc.publicnode.com", 8453),
  EVM("avalanche", "https://avalanche-c-chain-rpc.publicnode.com", 43114),
  EVM("cronos", "https://cronos-evm-rpc.publicnode.com", 25),
  EVM("sonic", "https://sonic-rpc.publicnode.com", 146),
  EVM("mantle", "https://mantle-rpc.publicnode.com", 5000),
  EVM("celo", "https://celo-rpc.publicnode.com", 42220),
  COS("cosmoshub", "https://cosmos-rest.publicnode.com", "uatom"),
  COS("osmosis", "https://osmosis-rest.publicnode.com", "uosmo"),
  COS("akash", "https://akash-rest.publicnode.com", "uakt"),
  COS("axelar", "https://axelar-rest.publicnode.com", "uaxl"),
  COS("celestia", "https://celestia-rest.publicnode.com", "utia"),
  COS("injective", "https://injective-rest.publicnode.com", "inj"),
  COS("dydx", "https://dydx-rest.publicnode.com", "adydx"),
  SUB("taler", "https://node.taler.uno", 10960),
  SUB("polkadot", "https://polkadot-asset-hub-rpc.polkadot.io", 0),
  SUB("kusama", "https://kusama-asset-hub-rpc.polkadot.io", 2),
];

/** Привычные написания сети: человек пишет «BTC» или «Ethereum», а не наш ключ. */
const ALIASES: Record<string, string> = {
  btc: "bitcoin", ltc: "litecoin", doge: "dogecoin", eth: "ethereum", erc20: "ethereum",
  bnb: "bsc", "bnb chain": "bsc", "bnb smart chain": "bsc", bep20: "bsc", matic: "polygon",
  "arbitrum one": "arbitrum", avax: "avalanche", "avalanche c-chain": "avalanche", cosmos: "cosmoshub",
  atom: "cosmoshub", osmo: "osmosis", tia: "celestia", tal: "taler", dot: "polkadot", ksm: "kusama",
};

export function chainNet(network: string | null | undefined, env: NodeJS.ProcessEnv = process.env): ChainNet | null {
  const k0 = (network ?? "").trim().toLowerCase();
  if (!k0) return null;
  const key = ALIASES[k0] ?? k0;
  const net = CHAIN_NETS.find((n) => n.key === key);
  if (!net) return null;
  const over = env[`BOOKS_CHAIN_${key.toUpperCase()}`]?.trim();
  return over ? { ...net, url: over.replace(/\/+$/, "") } : net;
}
