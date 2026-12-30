/**
 * Фото к акту списания (починка JY): приватный корень и адрес отдачи.
 *
 * Схема имени и проверка типа — у вложений AO и аватара BT (приём JN): имя придумываем
 * мы (24 hex + расширение), тип читается по первым байтам, `svg` в список не входит.
 * Акт — внутренний документ предприятия (повреждённый товар, недостача), и публичный
 * `/uploads/` для него не годится: отдаёт маршрут с проверкой права на склады.
 *
 * **При переносе на другую машину каталог надо воссоздать**, как корни AO, BI, DF, HM, JN.
 */

import { join } from "node:path";
import { isSafeAttachmentName } from "@/lib/cases/attachments";
import { avatarExtension } from "@/lib/avatar";

export { isSafeAttachmentName };

export const WRITE_OFF_PHOTO_MAX_BYTES = 8 * 1024 * 1024;
export const WRITE_OFF_PHOTOS_MAX = 4;

export function writeOffRoot(): string {
  return process.env.WRITE_OFF_MEDIA_ROOT ?? join(process.cwd(), ".private-uploads", "write-offs");
}

export function writeOffPhotoUrl(writeOffId: string, name: string): string {
  return `/api/write-off-photo/${writeOffId}/${name}`;
}

export function writeOffPhotoExt(head: Uint8Array): "png" | "jpg" | "webp" | null {
  return avatarExtension(head);
}
