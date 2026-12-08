/**
 * Права ключа API предприятия (ТЗ 16.2, слайс EM; запись — слайс EN) — чистый модуль.
 *
 * Пять прав, и у каждого есть действие. Права, за которым нет ни одного действия, в
 * проекте не заводим (правило BE: «обещание, а не доступ»), поэтому `offers:write` и
 * `stock:write` появились не «заранее», а вместе с маршрутами записи.
 *
 * `stock:write` открывает **и чтение остатков**, и запись движений: для учётной системы
 * это две стороны одной работы, и шестое право под сверку означало бы, что для неё надо
 * просить ещё одну галочку. Описание права говорит это словами.
 *
 * Отмечает права **владелец** при выдаче ключа: ключ работает со всем предприятием мимо
 * кабинета и мимо участка по точкам, то есть это выдача прав, а не работа с данными
 * (решение CL).
 */

export const API_SCOPES = [
  "sales:read",
  "events:read",
  "catalogue:read",
  "offers:write",
  "stock:write",
] as const;
export type ApiScope = (typeof API_SCOPES)[number];

export function isApiScope(value: string): value is ApiScope {
  return (API_SCOPES as readonly string[]).includes(value);
}

/**
 * Права, которыми работали ключи до слайса: чеки и события. Ими они и работали, поэтому
 * бэкфилл выдаёт ровно их — приписать ключу право, которого у него не было, значило бы
 * расширить доступ задним числом (прецеденты AR, DR, DV о бэкфиллах).
 */
export const LEGACY_SCOPES: ApiScope[] = ["sales:read", "events:read"];

/**
 * Разбор набора из формы или из базы. Незнакомое слово выбрасывается, порядок — реестра
 * (одна и та же строка прав у двух ключей обязана читаться одинаково), повторы снимаются.
 */
export function parseScopes(raw: unknown): ApiScope[] {
  if (!Array.isArray(raw)) return [];
  const asked = new Set<string>();
  for (const value of raw) if (typeof value === "string") asked.add(value.trim());
  return API_SCOPES.filter((scope) => asked.has(scope));
}

/**
 * Пустой набор прав ключом не является: такой ключ не умеет ничего, и выдать его значит
 * пообещать доступ, которого нет (правило BI «обманка хуже отказа»).
 */
export function scopesValid(scopes: readonly ApiScope[]): boolean {
  return scopes.length > 0;
}

export function hasScope(scopes: readonly string[], needed: ApiScope): boolean {
  return scopes.includes(needed);
}
