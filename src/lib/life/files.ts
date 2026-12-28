/**
 * Фото отметок «Моей жизни»: приватный корень и адрес отдачи.
 *
 * Схема имени и белый список — импортом у вложений AO (приём DF и HM): имя придумываем
 * мы (24 hex + расширение) — это и единственная защита пути склейки, `svg` в список не
 * входит. Публичный `/uploads/` отдаёт nginx без проверки, а здесь личная летопись:
 * пересланная ссылка была бы открыта навсегда.
 *
 * **При переносе на другую машину каталог надо воссоздать**, как корни вложений AO,
 * накладных BI, досье DF и чеков самозанятого HM.
 */

import { join } from "node:path";
import { isSafeAttachmentName } from "@/lib/cases/attachments";
import { avatarExtension } from "@/lib/avatar";

export { isSafeAttachmentName };

export const LIFE_PHOTO_MAX_BYTES = 8 * 1024 * 1024;

export function lifeRoot(): string {
  return process.env.LIFE_MEDIA_ROOT ?? join(process.cwd(), ".private-uploads", "life");
}

export function lifePhotoUrl(markId: string, name: string): string {
  return `/api/life-photo/${markId}/${name}`;
}

/** Тип — по первым байтам (правило BB), а не по заявке браузера. */
export function lifePhotoExt(head: Uint8Array): "png" | "jpg" | "webp" | null {
  return avatarExtension(head);
}
