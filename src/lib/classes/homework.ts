/**
 * Домашнее задание после занятия (слайс HS, ТЗ «Обратная связь в обе стороны») — чистые
 * правила, без Prisma и без узловых импортов: модуль читает и браузер (форма рабочего
 * листа). Правило уже стоило проекту упавшей сборки в AY.
 *
 * Задание уходит **в нитку** той же дверью, что рассылка группе (`postAsSpecialist`):
 * шестой модели переписки проект не заводит (отказы BP, BQ, DB, DN, ED, FF). Оно не
 * правится и не отменяется — ошибку исправляют новым заданием (дословно правило BP о
 * сообщении), и своей кнопки отзыва у него нет: сообщение отзывается существующей.
 */

import { parseHttpsUrl } from "@/lib/person/profile";
import { hasLink } from "@/lib/promos/rules";
import { PRO_ATTACH_MAX_BYTES } from "@/lib/specialists/chat-media";

/** Сколько знаков в задании. Это поручение на несколько шагов, а не статья. */
export const HOMEWORK_BODY_CHARS = 2000;

/** Фото к заданию: та же четвёрка и тот же потолок, что у вложений переписки (FP). */
export const HOMEWORK_PHOTOS_MAX = 4;
export const HOMEWORK_PHOTO_BYTES = PRO_ATTACH_MAX_BYTES;

/**
 * Сколько заданий в сутки на занятие. Своё число, а не общая квота с рассылкой (GZ):
 * общая означала бы «дал задание — не можешь предупредить о переносе». Три покрывают
 * «всей группе плюс двоим лично»; счёт идёт по самим строкам и **до** работы (приём BC).
 */
export const HOMEWORK_DAILY_PER_SLOT = 3;

export type HomeworkReason =
  | "body_required"
  | "body_too_long"
  | "link_invalid"
  | "link_in_body"
  | "too_many_today";

export type HomeworkInput = { body: string; linkUrl: string | null };

/**
 * Разбор задания.
 *
 * Текст обязателен — в отличие от сообщения с вложением (FP, `bodyRequired`): задание
 * это поручение словами, и фотография без слов поручением не является.
 *
 * Ссылок **в тексте** нет (правило BG): задание уходит уведомлением с нашего домена, и
 * за нажимаемую ссылку в нём отвечаем мы. Адрес материала — своё поле, и оно разбирается
 * парсером адресов, а не регуляркой (правило CP: «начинается на https://» читает логин
 * как хост).
 */
export function parseHomework(raw: { body?: unknown; linkUrl?: unknown }): { ok: true; value: HomeworkInput } | { ok: false; reason: HomeworkReason } {
  const body = typeof raw.body === "string" ? raw.body.trim() : "";
  if (!body) return { ok: false, reason: "body_required" };
  if (body.length > HOMEWORK_BODY_CHARS) return { ok: false, reason: "body_too_long" };
  if (hasLink(body)) return { ok: false, reason: "link_in_body" };

  const linkRaw = typeof raw.linkUrl === "string" ? raw.linkUrl.trim() : "";
  if (!linkRaw) return { ok: true, value: { body, linkUrl: null } };
  const link = parseHttpsUrl(linkRaw);
  if (!link) return { ok: false, reason: "link_invalid" };
  return { ok: true, value: { body, linkUrl: link } };
}

/**
 * Можно ли задать ещё одно задание по этому занятию. Отказ **до** работы и со словами:
 * погасшая кнопка обязана объяснять себя (правило BG).
 */
export function homeworkQuotaLeft(todayCount: number): number {
  return Math.max(0, HOMEWORK_DAILY_PER_SLOT - Math.max(0, todayCount));
}

/**
 * Кому можно задать. Отменённой записи — нельзя: человек на занятие не идёт (та же
 * граница, что у двери нитки FK). **Не пришедшему — можно**, и это сознательное отличие
 * от похвалы HQ: та утверждает факт («вы хорошо работали»), а задание это поручение, и
 * «догони пропущенное» законно.
 */
export function homeworkTargetAllowed(booking: { status: string }): boolean {
  return booking.status !== "CANCELLED";
}

export type HomeworkFileReason = "too_many" | "too_large" | "bad_type";

/** Имя файла придумываем мы: 24 hex плюс расширение — единственная защита склейки пути. */
const NAME_RE = /^[0-9a-f]{24}\.(png|jpg|webp)$/;

export function isSafeHomeworkFileName(name: string): boolean {
  return NAME_RE.test(name);
}

export function homeworkFileUrl(homeworkId: string, name: string): string {
  return `/api/class-homework-file/${homeworkId}/${name}`;
}

export type HomeworkPhoto = { name: string; filename: string; size: number; mime: string };

/** Имя, которое дал человек, показываем — значит, чистим от разметки (приём FP). */
function cleanFilename(raw: string): string {
  return raw.replace(/[<>"'`\\/]/g, "").trim().slice(0, 120) || "photo";
}

const PHOTO_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);

/** Колонка JSONB читается терпимо, мусор отбрасывается (правило чтения AO). */
export function parseHomeworkPhotos(value: unknown): HomeworkPhoto[] {
  if (!Array.isArray(value)) return [];
  const out: HomeworkPhoto[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const name = typeof r.name === "string" ? r.name : "";
    const mime = typeof r.mime === "string" ? r.mime : "";
    if (!isSafeHomeworkFileName(name) || !PHOTO_MIME.has(mime)) continue;
    out.push({
      name,
      filename: cleanFilename(typeof r.filename === "string" ? r.filename : name),
      size: typeof r.size === "number" && Number.isFinite(r.size) ? Math.max(0, Math.round(r.size)) : 0,
      mime,
    });
    if (out.length === HOMEWORK_PHOTOS_MAX) break;
  }
  return out;
}

export type HomeworkTaskView = {
  taskId: string;
  /** Отмечено ли учеником. Снимка не делаем: снял отметку — её нет тем же запросом. */
  done: boolean;
  doneAt: string | null;
};

export type HomeworkView = {
  id: string;
  body: string;
  linkUrl: string | null;
  photos: { url: string; filename: string }[];
  toGroup: boolean;
  createdAt: string;
};

/** Задание в том виде, в каком его рисует экран, — один автор на обе стороны (правило BI). */
export function homeworkView(row: {
  id: string;
  body: string;
  linkUrl: string | null;
  attachments: unknown;
  toGroup: boolean;
  createdAt: Date;
}): HomeworkView {
  return {
    id: row.id,
    body: row.body,
    linkUrl: row.linkUrl,
    photos: parseHomeworkPhotos(row.attachments).map((p) => ({
      url: homeworkFileUrl(row.id, p.name),
      filename: p.filename,
    })),
    toGroup: row.toGroup,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Сколько задач сделано — счёт для рабочего листа; второго числа рядом не заводим. */
export function doneCount(tasks: readonly { doneAt: Date | null }[]): number {
  return tasks.filter((t) => t.doneAt !== null).length;
}
