/**
 * Мера частоты публичного чтения паспортов (ТЗ 16.2 «публичные данные читаются свободно с
 * ограничением частоты», слайс EM).
 *
 * Мерим **по адресу**: ключа у публичного чтения нет по замыслу (просить регистрацию за
 * уже открытые сведения значило бы брать плату за страницу каталога), и мерить больше
 * нечего. Подпись клиента мерой не считается: она подделывается одной строкой — тот же
 * разбор, которым починка DA отказалась от исключений по подписи.
 *
 * **Нет Redis — дверь не запираем** (правило AR): публичное чтение не должно умирать
 * из-за нашего кэша. Пишем в лог и пропускаем.
 */
import { redis } from "@/lib/redis";
import { clientIp } from "@/lib/client-ip";

/** Живой человек с приложением делает единицы запросов в секунду; это потолок молотилки. */
export const PUBLIC_PER_MINUTE = 120;
/** Суточный обход каталога внешней системой: окно часа, мера на адрес. */
export const PUBLIC_PER_HOUR = 2000;

export type RateVerdict = {
  ok: boolean;
  limit: number;
  remaining: number;
  /** Сколько секунд до конца окна — в `retry-after` и в `x-ratelimit-reset`. */
  resetSeconds: number;
};

type Window = { seconds: number; limit: number };

const WINDOWS: Window[] = [
  { seconds: 60, limit: PUBLIC_PER_MINUTE },
  { seconds: 3_600, limit: PUBLIC_PER_HOUR },
];

export async function publicRate(req: Request, bucket = "papi"): Promise<RateVerdict> {
  const ip = clientIp(req);
  let verdict: RateVerdict = {
    ok: true,
    limit: PUBLIC_PER_HOUR,
    remaining: PUBLIC_PER_HOUR,
    resetSeconds: 3_600,
  };
  for (const window of WINDOWS) {
    const now = Date.now();
    const slot = Math.floor(now / (window.seconds * 1000));
    const key = `${bucket}:rate:${window.seconds}:${slot}:${ip}`;
    let used: number;
    try {
      used = await redis.incr(key);
      if (used === 1) await redis.expire(key, window.seconds);
    } catch (error) {
      console.error("public_api_rate_unavailable", error);
      return verdict;
    }
    const remaining = Math.max(0, window.limit - used);
    const resetSeconds = Math.max(1, Math.ceil(((slot + 1) * window.seconds * 1000 - now) / 1000));
    // Показываем то окно, которое ближе к исчерпанию: внешняя система должна видеть
    // настоящую границу, а не самую щедрую из двух.
    if (used > window.limit) return { ok: false, limit: window.limit, remaining: 0, resetSeconds };
    if (remaining < verdict.remaining) verdict = { ok: true, limit: window.limit, remaining, resetSeconds };
  }
  return verdict;
}

export function rateHeaders(verdict: RateVerdict): Record<string, string> {
  const headers: Record<string, string> = {
    "x-ratelimit-limit": String(verdict.limit),
    "x-ratelimit-remaining": String(verdict.remaining),
    "x-ratelimit-reset": String(verdict.resetSeconds),
  };
  if (!verdict.ok) headers["retry-after"] = String(verdict.resetSeconds);
  return headers;
}

export function publicJson(body: unknown, verdict: RateVerdict, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      // Публичное читается свободно, но кэш у нас свой: страница паспорта динамическая
      // (надзор и свёртки предложений меняются в ту же секунду), и ответ API — тоже.
      "cache-control": "no-store",
      // Читает его чужое приложение из браузера — иначе ответ ему недоступен вовсе.
      "access-control-allow-origin": "*",
      ...rateHeaders(verdict),
    },
  });
}

export function publicError(status: number, error: string, verdict: RateVerdict): Response {
  return publicJson({ error }, verdict, status);
}
