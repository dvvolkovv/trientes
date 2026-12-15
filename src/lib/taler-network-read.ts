/**
 * Чтение службы `taler-stats` **на сервере**: строка за сутки и итоги рисуются
 * сразу, а не после загрузки браузером (этап 3, раздел 4).
 *
 * Зачем. Блок службы был клиентским, и в разметке страницы стояло запасное
 * наше чтение цепи (слайс FR) — то есть в серверном тексте карточки было видно
 * не то число, которое видит человек. Для поисковика, пересланной ссылки и
 * проверки `curl` это значит, что страница говорит одно, а экран другое.
 *
 * График остаётся на клиенте: ряд в 37 КБ в полезной нагрузке на каждый показ,
 * при том что браузер тут же спросит его сам, — плата ни за что. Итоги весят сто
 * байт, и их сервер считает сам, суммой тех же строк.
 *
 * Кэш — Redis на две минуты, как у раздела пожертвований (AV): срок наш, а не
 * выведенный из поведения кэша `fetch`, и таймаут запроса с ним не спорит.
 * Молчание службы запоминается на полминуты — без этого каждый показ карточки
 * ждал бы таймаут заново. Нет Redis — читаем службу каждый раз: это дороже, а не
 * неверно (правило AR).
 */
import { cacheGet, cacheSet } from "@/lib/exchange-cache";
import {
  TALER_NETWORK_API,
  parseTalerSeries,
  parseTalerSummary,
  serializeTotals,
  talerTotals,
  type SerializedTotals,
} from "@/lib/taler-network";

/** Служба стоит за тем же адресом, что сайт (прокси nginx на rpc2). */
const ORIGIN = (process.env.PUBLIC_ORIGIN ?? "https://trientes.org").replace(/\/+$/, "");

/** Карточка ждать не может: служба своя и отвечает за доли секунды. */
export const TALER_READ_TIMEOUT_MS = 4_000;
/** Служба пишет сводку раз в две минуты — дольше держать нечего. */
const OK_TTL_SECONDS = 120;
/** Молчание помним меньше: вернётся — увидим в пределах полминуты. */
const DOWN_TTL_SECONDS = 30;
const CACHE_KEY = "taler:network:v1";

export type TalerNetworkServerData = {
  /** Сырой `summary.json`: клиент поднимает его тем же разбором (урок BX). */
  summaryRaw: unknown;
  /** Итоги ряда; `null` — ряд не ответил или не прошёл разбор. */
  totals: SerializedTotals | null;
};

type Cached = { ok: true; data: TalerNetworkServerData } | { ok: false };

async function get(path: string): Promise<unknown | null> {
  try {
    const res = await fetch(`${ORIGIN}${TALER_NETWORK_API}/${path}`, {
      cache: "no-store",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(TALER_READ_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

/**
 * Что из двух ответов получается: `null` — сводки нет, не та форма или
 * `check` ≠ `ok`, то есть блока службы нет вовсе и показывается запасное чтение
 * цепи. Сводка есть, а ряд не ответил — блок есть, **итогов и графика нет**, а
 * строка за сутки остаётся (раздел 5): это два разных ответа, и один не гасит
 * другой.
 */
export function talerServerData(
  summaryRaw: unknown,
  dayRaw: unknown,
): TalerNetworkServerData | null {
  if (!parseTalerSummary(summaryRaw)) return null;
  const rows = parseTalerSeries(dayRaw, "1d");
  const totals = rows ? talerTotals(rows) : null;
  return { summaryRaw, totals: totals ? serializeTotals(totals) : null };
}

/** Данные блока для сервера с кэшем; `null` — служба молчит или ответила не тем. */
export async function readTalerNetwork(): Promise<TalerNetworkServerData | null> {
  const cached = await cacheGet<Cached>(CACHE_KEY);
  if (cached) return cached.ok ? cached.data : null;

  const [summaryRaw, dayRaw] = await Promise.all([get("summary.json"), get("1d.json")]);
  const data = talerServerData(summaryRaw, dayRaw);
  await cacheSet(
    CACHE_KEY,
    data ? { ok: true, data } : { ok: false },
    data ? OK_TTL_SECONDS : DOWN_TTL_SECONDS,
  );
  return data;
}
