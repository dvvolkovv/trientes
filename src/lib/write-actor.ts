/**
 * Кто пишет: человек в кабинете или ключ API предприятия (слайс EN) — чистый модуль.
 *
 * Запись через API идёт **теми же функциями**, что интерфейс (правило BI «у числа один
 * автор»), и единственное, чем два пути различаются, — автор. У ключа нет человека,
 * поэтому в журнале предприятия `actorUserId` пуст, а строку подписывает сам ключ:
 * `via: "api"` и его номер (дословно `PRODUCTS_EXPORTED` в EM).
 *
 * У ключа нет и **участка по точкам**: участок сужает работу сотрудника (BE), а ключ
 * принадлежит предприятию целиком. Выдать ключу участок значило бы завести второй набор
 * прав рядом с ролями — болезнь своей копии (уборка AU).
 */

export type WriteActor =
  | { kind: "user"; userId: string; name: string | null }
  | { kind: "key"; keyId: string; name: string | null };

/** Автор строки журнала. У ключа человека нет — и приписывать его нельзя. */
export function actorUserId(actor: WriteActor): string | null {
  return actor.kind === "user" ? actor.userId : null;
}

/** Подпись ключа в `meta` строки журнала. У человека пусто: его видно по автору. */
export function actorMeta(actor: WriteActor): Record<string, string> {
  return actor.kind === "key" ? { via: "api", keyId: actor.keyId } : {};
}

/**
 * Кого не уведомлять: автору своего же действия вести не пишем (правила BF, BQ). У ключа
 * исключать некого — значит весть уйдёт всем владельцам, и это верно: действие сделала
 * учётная система, а не человек.
 */
export function actorExcludeUserId(actor: WriteActor): string | null {
  return actor.kind === "user" ? actor.userId : null;
}

/** Участок по точкам: у человека — свой, у ключа — всё предприятие. */
export function actorPointScope(actor: WriteActor, userScope: readonly string[]): string[] {
  return actor.kind === "user" ? [...userScope] : [];
}
