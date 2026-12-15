/**
 * Метка «ИИ» у кадров паспорта (слайс GL, решение владельца 6).
 *
 * Свой модуль, а не `image-jobs.ts`: его зовёт `applyProductFields` — единственная дверь
 * записи полей, — и тянуть туда сеанс и калитки незачем.
 */
import { prisma } from "@/lib/prisma";

/**
 * Метка «ИИ» у кадров паспорта (решение 6 владельца).
 *
 * Флаг ставит **сервер по журналу**, а не клиент: список адресов сверяется со своей же
 * таблицей заданий. Поэтому снять его нечем (мы перезаписываем поле), и поставить ложно
 * чужому кадру тоже — адрес обязан быть в таблице.
 */
export async function markAiPhotos(rows: unknown): Promise<unknown> {
  if (!Array.isArray(rows) || rows.length === 0) return rows;
  const urls = rows
    .map((r) => (r as { url?: unknown } | null)?.url)
    .filter((u): u is string => typeof u === "string");
  if (urls.length === 0) return rows;
  const made = await prisma.productImageJob.findMany({
    where: { savedUrl: { in: urls } },
    select: { savedUrl: true },
  });
  const ai = new Set(made.map((m) => m.savedUrl).filter((u): u is string => Boolean(u)));
  return rows.map((row) => {
    const r = { ...((row ?? {}) as Record<string, unknown>) };
    const url = typeof r.url === "string" ? r.url : null;
    // Клиентский флаг не читаем вовсе: он тут не источник (правило BI).
    delete r.ai;
    if (url && ai.has(url)) r.ai = true;
    return r;
  });
}
