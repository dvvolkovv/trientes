/**
 * Файлы уроков (слайс EC). Приватный корень, своё имя файла, проверка по первым байтам.
 *
 * Корень **свой**, а не под `trientes-private`: тот закрыт правами от nginx целиком, и
 * это и есть защита вложений дел (AO), бумаг поставки (BI) и досье (DF) — их отдаёт
 * только Node. Видео, наоборот, отдаёт nginx по подписи, то есть открыть ему пришлось бы
 * проход в закрытый корень и вместе с видео открыть всё остальное (поймано живым
 * прогоном: `setfacl u:www-data:x` на родителя открыл nginx и дела, и досье).
 *
 * **При переносе на другую машину каталог надо воссоздать** — как `trientes-uploads`.
 */
import { randomBytes } from "node:crypto";
import { join, resolve } from "node:path";

export const COURSE_MEDIA_ROOT =
  process.env.COURSE_MEDIA_ROOT ?? "/var/www/trientes-course-media";

/** Имя придумываем мы — это и единственная защита пути склейки (приём вложений AO). */
export function newLessonFileName(): string {
  return `cl-${randomBytes(12).toString("hex")}.mp4`;
}

const SAFE = /^cl-[0-9a-f]{24}\.mp4$/;

export function isSafeLessonFileName(name: string): boolean {
  return SAFE.test(name);
}

export function lessonFilePath(name: string): string | null {
  if (!isSafeLessonFileName(name)) return null;
  const root = resolve(COURSE_MEDIA_ROOT);
  const path = resolve(join(root, name));
  return path.startsWith(`${root}/`) ? path : null;
}

/**
 * Тип читается по первым байтам, а не по заявленному `Content-Type` (правило BB): файл
 * потом отдаёт nginx. `svg` в белый список не входит — это исполняемая разметка, а здесь
 * вообще только mp4: его играет `<video>` во всех живых браузерах.
 */
export function isMp4Head(head: Buffer): boolean {
  if (head.length < 12) return false;
  return head.subarray(4, 8).toString("ascii") === "ftyp";
}
