/**
 * Мягкая стена «в избранное» (этап 2 ТЗ аналитика, прототип пути гостя 24.12).
 *
 * Гость нажимает звёздочку — регистрация просится в тот миг, когда она нужна, а
 * после неё человек возвращается на ту же страницу, и отмеченное **уже** лежит в
 * избранном. Отмеченное едет в адресе возврата параметром `fav=<вид>:<ключ>`: оно
 * переживает и вход, и регистрацию с мастером карточки (IL), потому что адрес
 * возврата они несут и так. Своей таблицы «отложенных закладок» не заводим —
 * у гостя нет записи, к которой её привязать.
 */

export const FAV_PARAM = "fav";

export const FAV_KINDS = ["coin", "card", "exchange"] as const;
export type FavKind = (typeof FAV_KINDS)[number];

export type PendingFav = { kind: FavKind; id: string };

/** Та же форма ключа, что проверяют действия закладок. */
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,119}$/i;

export function encodeFav(f: PendingFav): string {
  return `${f.kind}:${f.id}`;
}

/** Негодное значение — «ничего не отложено», а не ошибка: адрес правят руками. */
export function parseFav(raw: string | null | undefined): PendingFav | null {
  if (!raw) return null;
  const i = raw.indexOf(":");
  if (i <= 0) return null;
  const kind = raw.slice(0, i);
  const id = raw.slice(i + 1);
  if (!(FAV_KINDS as readonly string[]).includes(kind)) return null;
  if (!ID_RE.test(id)) return null;
  return { kind: kind as FavKind, id };
}

/**
 * Адрес возврата: текущий путь со своими параметрами плюс `fav`. Прежний `fav`
 * заменяется — отложена всегда одна, последняя нажатая.
 */
export function returnPathWithFav(pathname: string, search: string, f: PendingFav): string {
  const q = new URLSearchParams(search);
  q.set(FAV_PARAM, encodeFav(f));
  return `${pathname}?${q.toString()}`;
}

/** Адрес без `fav` — тем, что уже исполнено, адресную строку не засоряем. */
export function stripFav(pathname: string, search: string, hash = ""): string {
  const q = new URLSearchParams(search);
  q.delete(FAV_PARAM);
  const s = q.toString();
  return `${pathname}${s ? `?${s}` : ""}${hash}`;
}
