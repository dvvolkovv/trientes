/**
 * Подпись поля истории паспорта: у рубрики и её стилей она одна — человеку это одно
 * утверждение («рубрика»), а не два поля. Свой модуль без серверных импортов: его читают
 * клиентские компоненты истории (ловушка AY с `node:*` в клиентской сборке).
 * Граница — `tests/product-edit-labels.test.ts`.
 */
export function fieldLabelKey(field: string): string {
  if (field === "rubricId" || field === "rubricStyleIds") return "rubric";
  return field;
}
