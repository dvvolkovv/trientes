/**
 * Где лежат вложения переписки (слайс FP).
 *
 * Свой приватный корень, а не `ORDER_MEDIA_ROOT`: его калитка — стороны **заказа**, а
 * нитка бывает без заказа вовсе (DN, FK, FL). Публичный `/uploads/` отдаёт nginx без
 * всякой проверки, а здесь ходят снимки чужой квартиры и чужой голос — та же причина,
 * по которой вне публичных корней лежат вложения дел (AO), накладные (BI) и досье (DF).
 *
 * **При переносе на другую машину каталог надо воссоздать**, как `trientes-uploads`.
 */
import { join } from "node:path";

export function proChatRoot(): string {
  return process.env.PRO_CHAT_MEDIA_ROOT ?? join(process.cwd(), ".private-uploads", "pro-chats");
}

/** Путь файла. Имя придумали мы, и его форма — единственная защита склейки пути. */
export function proChatFilePath(threadId: string, name: string): string {
  return join(proChatRoot(), threadId, name);
}
