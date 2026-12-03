/**
 * Снимки дефектовки, акта и отзыва — приватные файлы (слайс DE).
 *
 * Это снимки чужой квартиры, а не логотип: публичный `/uploads/` отдаётся nginx
 * вообще без проверки, и пересланная ссылка была бы открыта навсегда. Та же
 * причина, по которой вложения переписки комплайнса (AO) и накладные поставки
 * (BI) лежат вне публичных корней.
 *
 * Схема имени и белый список взяты у вложений AO **импортом**, а не копией: имя
 * придумываем мы (24 hex + расширение), `svg` в список не входит — это
 * исполняемая разметка. Копия правила разошлась бы с первой.
 *
 * **Видео в слайсе нет честно:** приватную отдачу делает Node-процесс, а он
 * отдаёт файл целиком, без `Range` — тридцать мегабайт на каждый запрос в веб с
 * потолком 1 ГБ; nginx приватного пути не знает по построению.
 */

import { extForMime, isSafeAttachmentName } from "@/lib/cases/attachments";
import { ORDER_MEDIA_PER_DOC } from "@/lib/orders/media-kinds";

export { extForMime, isSafeAttachmentName };
export {
  ORDER_MEDIA_KINDS,
  ORDER_MEDIA_PER_DOC,
  isOrderMediaKind,
  type OrderMediaKind,
} from "@/lib/orders/media-kinds";

export type OrderMedia = {
  name: string;
  filename: string;
  size: number;
  mime: string;
  at: string;
};

export function orderMediaUrl(orderId: string, name: string): string {
  return `/api/order-media/${orderId}/${name}`;
}

/** Имя, которое дал человек, показываем — значит, чистим от разметки. */
function cleanFilename(raw: string): string {
  return raw.replace(/[<>"'`\\/]/g, "").trim().slice(0, 120) || "file";
}

/** Колонка JSONB: читаем терпимо, мусор отбрасываем (правило чтения AO). */
export function parseOrderMedia(value: unknown): OrderMedia[] {
  if (!Array.isArray(value)) return [];
  const out: OrderMedia[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const name = typeof r.name === "string" ? r.name : "";
    const mime = typeof r.mime === "string" ? r.mime : "";
    if (!isSafeAttachmentName(name) || !extForMime(mime)) continue;
    out.push({
      name,
      filename: cleanFilename(typeof r.filename === "string" ? r.filename : name),
      size: typeof r.size === "number" && Number.isFinite(r.size) ? Math.max(0, Math.round(r.size)) : 0,
      mime,
      at: typeof r.at === "string" ? r.at : "",
    });
    if (out.length === ORDER_MEDIA_PER_DOC) break;
  }
  return out;
}

/** Картинку показываем на месте, pdf — ссылкой: отрисовать его нечем. */
export function isImageMedia(media: OrderMedia): boolean {
  return media.mime.startsWith("image/");
}
