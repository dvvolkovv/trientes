/**
 * Потолок попыток на один код сопряжения (слайс ID).
 *
 * Код короткий, и единственная защита от подбора «номер ссылки к чужому коду» — это
 * скорость: десять попыток, дальше молчание. Счёт живёт в Redis, и **нет Redis — дверь
 * не запираем** (правило AR): кошелёк человека не должен умирать из-за нашего кэша.
 */
import { redis } from "@/lib/redis";

export const PAIR_ATTEMPTS_MAX = 10;
/** Окно равно жизни кода: считать дольше незачем, код всё равно умрёт. */
export const PAIR_ATTEMPTS_TTL_S = 10 * 60;

export async function bumpPairAttempt(code: string): Promise<{ blocked: boolean }> {
  try {
    const key = `pair:try:${code}`;
    const n = await redis.incr(key);
    if (n === 1) await redis.expire(key, PAIR_ATTEMPTS_TTL_S);
    return { blocked: n > PAIR_ATTEMPTS_MAX };
  } catch {
    return { blocked: false };
  }
}
