/**
 * Обновление базы стран. Слайс FW. Прогон воркера раз в месяц плюс
 * `npx tsx scripts/geoip-sync.ts` руками.
 *
 * Источник — **db-ip country lite** (CC BY 4.0, без регистрации и без ключа; проверено
 * живым запросом 12 декабря 2026: 4,5 МБ). Платных тарифов и ключей на почту владельца не
 * берём (решение BL), чужую службу на путь посетителя не ставим (разбор BH): база живёт у
 * нас, и страница читает её из памяти.
 *
 * Имя файла источника несёт месяц, поэтому пробуем текущий месяц, а при осечке —
 * предыдущий: первого числа новый файл выкладывают не в полночь, и «нет базы» на сутки
 * было бы хуже месячной давности (правило AB: молчание источника прежние числа не стирает).
 */
import { createGunzip } from "node:zlib";
import { Readable } from "node:stream";
import { createInterface } from "node:readline";
import { packRanges, parseDbipLine, type GeoRange } from "@/lib/geoip/format";
import { writeGeoFile, geoipStats } from "@/lib/geoip/store";

const BASE = process.env.GEOIP_SOURCE_BASE || "https://download.db-ip.com/free";
const TIMEOUT_MS = 120_000;
/** Месяц уже прочитанной базы не качаем заново: 4,5 МБ впустую. */
export const GEOIP_MAX_AGE_DAYS = 45;

export function sourceUrl(year: number, month: number): string {
  const mm = String(month).padStart(2, "0");
  return `${BASE}/dbip-country-lite-${year}-${mm}.csv.gz`;
}

export function monthsToTry(now: Date): { year: number; month: number }[] {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth() + 1;
  const prev = m === 1 ? { year: y - 1, month: 12 } : { year: y, month: m - 1 };
  return [{ year: y, month: m }, prev];
}

async function fetchRanges(url: string): Promise<GeoRange[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { "user-agent": "trientes.org/1.0" } });
    if (!res.ok || !res.body) throw new Error(`geoip: http ${res.status}`);
    const stream = Readable.fromWeb(res.body as never).pipe(createGunzip());
    const lines = createInterface({ input: stream, crlfDelay: Infinity });
    const out: GeoRange[] = [];
    for await (const line of lines) {
      const r = parseDbipLine(line);
      if (r) out.push(r);
    }
    return out;
  } finally {
    clearTimeout(timer);
  }
}

export type GeoipSyncResult =
  | { ok: true; count: number; url: string }
  | { ok: false; reason: "fresh" | "download_failed" | "empty" };

export async function syncGeoip(opts: { force?: boolean; now?: Date } = {}): Promise<GeoipSyncResult> {
  const now = opts.now ?? new Date();
  if (!opts.force) {
    const st = await geoipStats();
    if (st.ok && st.updatedAt && now.getTime() - st.updatedAt.getTime() < GEOIP_MAX_AGE_DAYS * 86_400_000) {
      return { ok: false, reason: "fresh" };
    }
  }
  let ranges: GeoRange[] = [];
  let used = "";
  for (const { year, month } of monthsToTry(now)) {
    const url = sourceUrl(year, month);
    try {
      ranges = await fetchRanges(url);
      used = url;
      if (ranges.length) break;
    } catch {
      // Следующий месяц в списке. Молчание источника прежнюю базу не трогает.
    }
  }
  if (!used) return { ok: false, reason: "download_failed" };
  // Пустой разбор базу не затирает: ноль диапазонов означает смену формата, а не отмену
  // стран (прецедент табло в BO).
  if (ranges.length < 1000) return { ok: false, reason: "empty" };
  await writeGeoFile(packRanges(ranges));
  return { ok: true, count: ranges.length, url: used };
}
