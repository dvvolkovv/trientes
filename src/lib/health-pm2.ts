/**
 * Лимит памяти живых процессов против `ecosystem.config.js`.
 *
 * Болезнь известна и рецидивирует: pm2 **кладёт** `max_memory_restart` в
 * окружение процесса, а при `pm2 restart --update-env` читает его оттуда и
 * ставит **выше файла** конфига. Значение так воспроизводит себя: один
 * неосторожный перезапуск — и веб живёт с лимитом 300 МБ вместо гигабайта,
 * перезапускаясь по памяти каждые 10–30 минут, а каждый такой перезапуск —
 * окно 502 для всех (19 ноября таких окон было три; память
 * `project_trientes_pm2_env_memory_limit`).
 *
 * Лечение в двух местах: `scripts/pm2-restart.sh` — единственная правильная
 * дверь перезапуска, а эта проверка **замечает рецидив сама**, не дожидаясь,
 * пока окна 502 заметит человек. Ожидаемое значение берётся из того же файла
 * конфига, что исполняет pm2: второй список лимитов разошёлся бы с первым
 * (болезнь AU).
 */

import { execFile } from "node:child_process";

export type PmLimit = { name: string; liveBytes: number | null; wantBytes: number | null };

/** `1024M`, `512M`, `1G` → байты. Непонятное — null: догадка тут хуже молчания. */
export function parseMemory(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return Math.trunc(value);
  if (typeof value !== "string") return null;
  const m = /^(\d+(?:\.\d+)?)\s*([kmg]?)b?$/i.exec(value.trim());
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = (m[2] ?? "").toLowerCase();
  const mul = unit === "g" ? 1024 ** 3 : unit === "m" ? 1024 ** 2 : unit === "k" ? 1024 : 1;
  return Math.trunc(n * mul);
}

/** Процессы, у которых живой лимит расходится с конфигом. */
export function mismatchedLimits(rows: PmLimit[]): PmLimit[] {
  return rows.filter((r) => r.wantBytes !== null && r.liveBytes !== null && r.liveBytes !== r.wantBytes);
}

type PmEnv = { name?: string; pm2_env?: { max_memory_restart?: unknown } };

/** Живые лимиты от pm2. Бросает — отчёт скажет, что проверки не было. */
export async function readPmLimits(
  listJson: () => Promise<string> = () =>
    new Promise((resolve, reject) => {
      execFile("pm2", ["jlist"], { timeout: 10_000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) =>
        err ? reject(err) : resolve(stdout),
      );
    }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  config: () => any = () => require("../../ecosystem.config.js"),
): Promise<PmLimit[]> {
  const live = JSON.parse(await listJson()) as PmEnv[];
  const want = new Map<string, number | null>();
  for (const app of (config()?.apps ?? []) as { name?: string; max_memory_restart?: unknown }[]) {
    if (typeof app?.name === "string") want.set(app.name, parseMemory(app.max_memory_restart));
  }
  return live
    .filter((p): p is PmEnv & { name: string } => typeof p.name === "string")
    .map((p) => ({
      name: p.name,
      liveBytes: parseMemory(p.pm2_env?.max_memory_restart),
      wantBytes: want.get(p.name) ?? null,
    }));
}
