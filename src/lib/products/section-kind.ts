/**
 * Как называть раздел позиций предприятия (слайс IY). У студии йоги «Товары» и
 * «Добавить паспорт» — чужие слова: она заводит занятия. Поэтому раздел зовётся по роду
 * занятий: виды деятельности названы и среди них нет ни одного, где продают вещи, —
 * «Услуги и занятия». Видов нет (их не называли) — прежнее слово: угадывать за
 * предприятие нельзя (fail-open, приём GS).
 */
const GOODS_ACTIVITIES = new Set(["goods", "food", "manufacturing"]);

export function servicesFirst(activities: readonly string[] | null | undefined): boolean {
  const list = activities ?? [];
  return list.length > 0 && !list.some((a) => GOODS_ACTIVITIES.has(a));
}

/**
 * Звать ли на экран услуги (слайс JE): индивидуальная услуга и аренда ведутся тем же
 * экраном, что занятие, и он нужен тем, у кого среди видов деятельности есть услуги,
 * занятия или проживание. Видов нет — общий мастер остаётся главной дверью (fail-open GS).
 */
const SERVICE_ACTIVITIES = new Set(["services", "classes", "lodging"]);
export function servicesComposerOpen(activities: readonly string[] | null | undefined): boolean {
  return (activities ?? []).some((a) => SERVICE_ACTIVITIES.has(a));
}

/** Можно ли звать этого человека на экран «Новое занятие»: нужен весь путь целиком. */
export function classesComposerOpen(activities: readonly string[] | null | undefined): boolean {
  return (activities ?? []).includes("classes");
}

/** Ключ подписи плитки кабинета предприятия: «Товары» у студии зовутся «Услуги и занятия». */
export function tileLabelKey(key: string, activities: readonly string[] | null | undefined): string {
  return key === "products" && servicesFirst(activities) ? "productsServicesTile" : `tiles.${key}`;
}

/**
 * Открывается ли позиция в экране занятия (вариант B, 26.12), а не в общей форме паспорта.
 * Только самостоятельное занятие, абонемент (слайс JD), услуга или аренда (слайс JE): у вида (DY) и у модели с видами цена и расписание живут
 * у каждого вида, и экран одного занятия показал бы их неверно.
 */
export function opensInComposer(p: { kind: string; parentId: string | null; variantCount: number }): boolean {
  return COMPOSER_KINDS.has(p.kind) && p.parentId === null && p.variantCount === 0;
}

const COMPOSER_KINDS = new Set(["CLASS", "PASS", "SERVICE", "BOOKING"]);
