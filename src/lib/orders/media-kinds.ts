/**
 * Вид документа, к которому приписан снимок, и потолок их числа.
 *
 * Отдельный модуль без Prisma и без узловых импортов: его читает браузер
 * (форма загрузки), а `orders/media.ts` тянет разбор JSONB — правило уже
 * стоило проекту упавшей сборки в AY («чистая мелочь, нужная браузеру, не
 * должна жить в модуле с серверными импортами»).
 */

export const ORDER_MEDIA_KINDS = ["survey", "act", "review"] as const;
export type OrderMediaKind = (typeof ORDER_MEDIA_KINDS)[number];

export const ORDER_MEDIA_PER_DOC = 8;

export function isOrderMediaKind(value: string): value is OrderMediaKind {
  return (ORDER_MEDIA_KINDS as readonly string[]).includes(value);
}
