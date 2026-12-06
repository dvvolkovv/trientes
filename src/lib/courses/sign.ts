/**
 * Подписанная ссылка на видео урока (слайс EC).
 *
 * Отдаёт файл **nginx**, а не Node: приватные файлы у нас отдаёт процесс целиком и без
 * `Range` (разбор DE), то есть перемотка рвалась бы, а полчаса видео держали бы запрос в
 * вебе с потолком памяти. Модуль `secure_link` в живом nginx есть (проверено `nginx -V`).
 *
 * Честно про силу (та же честность, что у капчи AR): ссылка живёт `LINK_TTL_SEC`, и
 * ушедшая в чужие руки работает до истечения срока. Защиты от копирования у нас нет и не
 * обещается — так и сказано продавцу на экране.
 */
import { createHash } from "node:crypto";
import { LINK_TTL_SEC } from "@/lib/courses/rules";

export const COURSE_MEDIA_PREFIX = "/course-media/";

function secret(): string | null {
  return process.env.COURSE_LINK_SECRET || null;
}

/**
 * Формат — тот самый, который проверяет nginx:
 * `secure_link $arg_md5,$arg_e; secure_link_md5 "<secret>$secure_link_expires$uri";`
 * то есть base64url(md5_raw(secret + expires + uri)) без выравнивающих знаков.
 *
 * Секрет стоит **первым** не для красоты: в строке `"$secure_link_expires$uri<secret>"`
 * nginx читает `$uri<secret>` как одно имя переменной и падает на старте (поймано при
 * выкладке слайса).
 */
export function signCourseMedia(fileName: string, now: Date = new Date()): { url: string; expiresAt: Date } | null {
  const key = secret();
  if (!key) return null;
  const expires = Math.floor(now.getTime() / 1000) + LINK_TTL_SEC;
  const uri = `${COURSE_MEDIA_PREFIX}${fileName}`;
  const digest = createHash("md5")
    .update(`${key}${expires}${uri}`)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
  return { url: `${uri}?md5=${digest}&e=${expires}`, expiresAt: new Date(expires * 1000) };
}

export function courseLinkConfigured(): boolean {
  return secret() !== null;
}
