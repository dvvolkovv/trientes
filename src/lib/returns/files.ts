/**
 * Фотографии к заявке на возврат (слайс HN): приватный корень и адрес отдачи.
 *
 * Корень свой, девятый. Публичный корень паспорта (DM) не годится: фото брака относится
 * к покупке и видно двоим, а не каталогу мира. Корень вложений дел (AO) не годится тоже:
 * его калитка — стороны **дела**, а заявка живёт до дела и бывает решена без него вовсе.
 *
 * Схема имени и белый список — импортом у вложений AO (приём DF, HM): имя придумываем мы
 * (24 hex + расширение), и это единственная защита пути склейки; `svg` в список не входит
 * — это исполняемая разметка. Видео нет: приватную отдачу делает Node-процесс, он отдаёт
 * файл целиком и без `Range` (решение DE).
 *
 * **При переносе на другую машину каталог надо воссоздать**, как `trientes-uploads` и
 * корни вложений AO, накладных BI, досье DF, снимков заказа DE и чеков расходов HM.
 */
import { join } from "node:path";
import { isSafeAttachmentName } from "@/lib/cases/attachments";
import { avatarExtension } from "@/lib/avatar";

export { isSafeAttachmentName };

/** Сторож, а не норма: фото брака — это снимок с телефона, а не архив. */
export const RETURN_PHOTO_BYTES = 8 * 1024 * 1024;

export function returnMediaRoot(): string {
  return process.env.RETURN_MEDIA_ROOT ?? join(process.cwd(), ".private-uploads", "returns");
}

/**
 * Адрес отдачи ключуется **чеком**, а не заявкой: фото приходят раньше, чем заявка
 * заведена (человек снимает брак и только потом жмёт «отправить»), и двухшаговая
 * загрузка оставила бы сиротливые файлы при каждой закрытой вкладке. Чек — опора
 * постоянная: заявка на него ровно одна.
 */
export function returnPhotoUrl(saleId: string, name: string): string {
  return `/api/return-photo/${saleId}/${name}`;
}

/**
 * Имя файла внутри адреса отдачи. Адрес собираем мы сами, поэтому разбор нужен ровно для
 * того, чтобы отличить наш файл от чужой строки.
 */
export function returnPhotoName(url: string): string | null {
  const m = /^\/api\/return-photo\/[A-Za-z0-9_-]+\/([A-Za-z0-9._-]+)$/.exec(url);
  return m && isSafeAttachmentName(m[1]) ? m[1] : null;
}

/**
 * Наш ли это кадр и этого ли чека (приём `isOwnMedia` в BY). Браузер присылает список
 * адресов, и принять его на слово значило бы дать покупателю вписать в документ чужую
 * ссылку, которую потом покажут продавцу и модератору картинкой.
 */
export function isOwnReturnPhoto(saleId: string, url: string): boolean {
  const name = returnPhotoName(url);
  return name !== null && url === returnPhotoUrl(saleId, name);
}

export function photoExt(head: Uint8Array): "png" | "jpg" | "webp" | null {
  return avatarExtension(head);
}
