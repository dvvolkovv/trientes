/**
 * Файлы закрытого досье (слайс DF): приватный корень и адрес отдачи.
 *
 * Схема имени и белый список взяты у вложений AO **импортом**, а не копией: имя
 * придумываем мы (24 hex + расширение) — это и единственная защита пути склейки,
 * `svg` в список не входит (исполняемая разметка). Публичный `/uploads/` отдаётся
 * nginx вообще без проверки, а здесь лежат дипломы и допуски, то есть
 * пересланная ссылка была бы открыта навсегда.
 *
 * **При переносе на другую машину каталог надо воссоздать**, как
 * `trientes-uploads` и корни вложений AO, накладных BI и снимков заказа DE.
 */

import { join } from "node:path";
import { extForMime, isSafeAttachmentName } from "@/lib/cases/attachments";

export { extForMime, isSafeAttachmentName };

export function dossierRoot(): string {
  return process.env.SPECIALIST_DOSSIER_ROOT ?? join(process.cwd(), ".private-uploads", "dossier");
}

export function dossierDocUrl(docId: string, name: string): string {
  return `/api/dossier-doc/${docId}/${name}`;
}

/** Имя, которое дал человек, показываем — значит, чистим от разметки (правило DE). */
export function cleanFilename(raw: string): string {
  return raw.replace(/[<>"'`\\/]/g, "").trim().slice(0, 120) || "file";
}
