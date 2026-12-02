/**
 * Какие монеты принимает эквайринг (ТЗ от 29.11.2026, § 1).
 *
 * Жалоба владельца: предприниматель отмечает монеты из полного списка, а
 * эквайринг принимает не все из них — клиент видит монеты, которыми заплатить
 * нельзя. Живой пример у Sangita: в карточке стояли SOL, XMR и XRP, которых
 * служба оплаты не принимает вовсе.
 *
 * Список спрашивается у самой службы: `GET /cabinet/api/register/terms` —
 * единственная её точка, открытая без подписи кошелька (проверено живым
 * запросом 2 декабря: двадцать строк, семнадцать тикеров). Своего списка мы не
 * держим: у числа один автор, и вторая таблица разошлась бы с первой в тот же
 * день, когда служба добавит сеть.
 *
 * Ответ читается строго, как и описание ссылки (`parseLinkPayload`): поле не той
 * формы делает ответ не ответом, а не поводом догадаться.
 */
import { PAY_LINK_API, readCapped } from "@/lib/pay-link/service";

/** Запрос идёт из фона и с отрисовки страницы — срок короткий (правило BH). */
export const TERMS_TIMEOUT_MS = 4_000;
/** Ответ не больше 64 КБ: это перечень монет, а не выгрузка. */
export const TERMS_MAX_BYTES = 64 * 1024;

export type AcquiringCoin = {
  /** Тикер, как его называет служба: им монета и опознаётся в нашем каталоге. */
  symbol: string;
  /** Сети, в которых служба принимает эту монету (USDT — сразу в трёх). */
  networks: string[];
};

export type AcquiringTerms = {
  coins: AcquiringCoin[];
  /** Доля службы в миллионных долях — её показываем продавцу, а не покупателю. */
  feePpm: number | null;
};

const SYMBOL = /^[A-Z0-9]{2,12}$/;
const NETWORK = /^[a-z0-9-]{2,24}$/;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Разбор ответа. `null` — ответ не той формы.
 *
 * **Пустой список монет ответом не считается**: служба без единой монеты не
 * принимала бы платежи вовсе, а пустота в этом поле почти наверняка значит, что
 * форма ответа сменилась. Тот же разбор, которым уборка BO отказалась затирать
 * табло пустой выборкой.
 */
export function parseAcquiringTerms(raw: unknown): AcquiringTerms | null {
  if (!isObj(raw)) return null;
  if (!Array.isArray(raw.coins)) return null;
  const bySymbol = new Map<string, Set<string>>();
  for (const item of raw.coins) {
    if (!isObj(item)) continue;
    const symbol = typeof item.symbol === "string" ? item.symbol.trim().toUpperCase() : "";
    if (!SYMBOL.test(symbol)) continue;
    const network = typeof item.network === "string" ? item.network.trim().toLowerCase() : "";
    const set = bySymbol.get(symbol) ?? new Set<string>();
    if (NETWORK.test(network)) set.add(network);
    bySymbol.set(symbol, set);
  }
  if (bySymbol.size === 0) return null;
  const feePpm = typeof raw.fee_ppm === "number" && Number.isFinite(raw.fee_ppm) ? raw.fee_ppm : null;
  return {
    // Порядок — как отдала служба: он осмысленный (BTC, ETH, стейблы), и
    // пересортировать его значило бы завести свой порядок поверх её.
    coins: [...bySymbol].map(([symbol, networks]) => ({ symbol, networks: [...networks].sort() })),
    feePpm,
  };
}

/**
 * Спросить службу. `null` — не ответила или ответила не тем: прежний список при
 * этом не стирается (решение на уровне кэша), потому что «служба молчит» и
 * «монету перестали принимать» — разные вещи.
 */
export async function fetchAcquiringTerms(
  opts: { fetchImpl?: typeof fetch } = {},
): Promise<AcquiringTerms | null> {
  const call = opts.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await call(`${PAY_LINK_API}/cabinet/api/register/terms`, {
      method: "GET",
      cache: "no-store",
      redirect: "manual",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(TERMS_TIMEOUT_MS),
    });
  } catch {
    return null;
  }
  if (!res.ok) return null;
  const text = await readCapped(res, TERMS_MAX_BYTES).catch(() => null);
  if (text === null) return null;
  try {
    return parseAcquiringTerms(JSON.parse(text));
  } catch {
    return null;
  }
}
