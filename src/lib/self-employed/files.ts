/**
 * Фотографии чеков расходов (слайс HM): приватный корень и адрес отдачи.
 *
 * Схема имени и белый список взяты у вложений AO **импортом** (приём DF): имя придумываем
 * мы (24 hex + расширение) — это и единственная защита пути склейки, `svg` в список не
 * входит. Публичный `/uploads/` отдаёт nginx вообще без проверки, а здесь лежат личные
 * финансовые бумаги человека: пересланная ссылка была бы открыта навсегда.
 *
 * **При переносе на другую машину каталог надо воссоздать**, как `trientes-uploads` и
 * корни вложений AO, накладных BI, досье DF и снимков заказа DE.
 */

import { join } from "node:path";
import { isSafeAttachmentName } from "@/lib/cases/attachments";
import { avatarExtension } from "@/lib/avatar";

export { isSafeAttachmentName };

export function selfEmployedRoot(): string {
  return process.env.SELF_EMPLOYED_DOCS_ROOT ?? join(process.cwd(), ".private-uploads", "self-employed");
}

export function expensePhotoUrl(expenseId: string, name: string): string {
  return `/api/self-employed-doc/${expenseId}/${name}`;
}

/**
 * Фотография чека — только картинка, и тип читается **по первым байтам** (правило BB):
 * заявленный `Content-Type` пишет браузер, а файл потом отдаёт наш же маршрут. `svg` в
 * список не входит — это исполняемая разметка.
 */
export function photoExt(head: Uint8Array): "png" | "jpg" | "webp" | null {
  return avatarExtension(head);
}
