/**
 * Список монет эквайринга с запасом в Redis (ТЗ от 29.11.2026, § 1).
 *
 * «Список периодически синхронизируется: если эквайринг перестал принимать
 * монету, она автоматически исчезает с карточек» — это и делает запас с
 * коротким сроком: карточка читает его, а не службу, и обновляется он сам.
 *
 * Два ключа, и смысл у них разный. Свежий (`:v1`, час) — то, что показываем;
 * последний известный (`:last`, неделя) — страховка на случай, когда служба
 * молчит: ветхий список честнее пустого блока (тот же разбор, которым уборка BO
 * оставила на табло ветхую котировку вместо пустоты). Молчание тоже
 * запоминается на минуту — иначе каждый показ карточки ждал бы таймаут заново
 * (правило рельса пожертвований).
 */
import { cacheGet, cacheSet } from "@/lib/exchange-cache";
import { fetchAcquiringTerms, type AcquiringTerms } from "@/lib/pay-link/terms";

const KEY = "acquiring:terms:v1";
const LAST_KEY = "acquiring:terms:last:v1";
const DOWN_KEY = "acquiring:terms:down:v1";

const TTL_SECONDS = 60 * 60;
const LAST_TTL_SECONDS = 7 * 24 * 60 * 60;
const DOWN_TTL_SECONDS = 60;

export type AcquiringRead = {
  terms: AcquiringTerms;
  /** Список взят из страховки: служба сейчас молчит. */
  stale: boolean;
};

/**
 * Монеты эквайринга для отрисовки. `null` — служба молчит и прежнего списка
 * нет вовсе: тогда блок монет у магазина с подключённым приёмом платежей не
 * показывается, а не придумывается.
 */
export async function readAcquiringTerms(): Promise<AcquiringRead | null> {
  const fresh = await cacheGet<AcquiringTerms>(KEY);
  if (fresh) return { terms: fresh, stale: false };
  const last = await cacheGet<AcquiringTerms>(LAST_KEY);
  // Служба отказывала минуту назад — второй раз в неё не ходим: ответ будет тот же.
  if (await cacheGet<number>(DOWN_KEY)) {
    return last ? { terms: last, stale: true } : null;
  }
  const terms = await fetchAcquiringTerms();
  if (!terms) {
    await cacheSet(DOWN_KEY, 1, DOWN_TTL_SECONDS);
    return last ? { terms: last, stale: true } : null;
  }
  await Promise.all([cacheSet(KEY, terms, TTL_SECONDS), cacheSet(LAST_KEY, terms, LAST_TTL_SECONDS)]);
  return { terms, stale: false };
}

/**
 * Обновить запас из воркера. Прогон нужен затем, чтобы страницы почти никогда
 * не ждали чужую службу сами: отрисовка карточки — не место для сетевого
 * запроса (разбор BH о странице биржи, висевшей пятьдесят секунд).
 */
export async function refreshAcquiringTerms(): Promise<{ coins: number } | null> {
  const terms = await fetchAcquiringTerms();
  if (!terms) return null;
  await Promise.all([cacheSet(KEY, terms, TTL_SECONDS), cacheSet(LAST_KEY, terms, LAST_TTL_SECONDS)]);
  return { coins: terms.coins.length };
}
