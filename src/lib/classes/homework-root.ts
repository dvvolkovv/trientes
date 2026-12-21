/**
 * Где лежат фото домашнего задания (слайс HS) — девятый приватный корень.
 *
 * Своего корня, а не `PRO_CHAT_MEDIA_ROOT`: тот ключуется ниткой, а задание уходит в
 * N ниток разом, и файлы пришлось бы копировать по человеку. Файл принадлежит тому, что
 * он подтверждает (правило BI), поэтому путь — по заданию.
 *
 * Публичный `/uploads/` отдаёт nginx без всякой проверки, а тут снимки с занятия и
 * материалы студии — та же причина, по которой вне публичных корней лежат вложения дел
 * (AO), накладные (BI), досье (DF) и вложения переписки (FP).
 *
 * **При переносе на другую машину каталог надо воссоздать**, как `trientes-uploads`.
 */
import { join } from "node:path";

export function homeworkRoot(): string {
  return process.env.CLASS_HOMEWORK_ROOT ?? join(process.cwd(), ".private-uploads", "class-homework");
}

/** Путь файла. Имя придумали мы, и его форма — единственная защита склейки пути. */
export function homeworkFilePath(homeworkId: string, name: string): string {
  return join(homeworkRoot(), homeworkId, name);
}
