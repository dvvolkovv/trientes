import { SUPPORTED_LOCALES } from "@/lib/locales";
import { BASE_NAMESPACES, ROUTE_NAMESPACES } from "./route-namespaces.generated";

/**
 * Словарь, который уезжает в браузер, — по маршруту, а не целиком.
 *
 * Зачем. `NextIntlClientProvider` стоит в корневой раскладке и до сих пор
 * получал **весь** словарь: живой замер главной 17.12.2026 показал 900 КБ из
 * 2,4 МБ разметки, и в них ехали строки мастера паспорта, кабинета продавца и
 * жалобы правообладателя — человеку, который смотрит список монет. Клиентские
 * компоненты страницы спрашивают считанные области (у главной их три), и
 * остальное — плата ни за что.
 *
 * Как устроено. Набор областей каждого маршрута **выводится из кода**
 * сканером (`scripts/i18n/scan.ts`): он обходит граф импортов от `page.tsx` и
 * раскладок над ней, отмечает границу `"use client"` и собирает литералы
 * `useTranslations("…")`. Результат лежит сгенерированным файлом
 * (`route-namespaces.generated.ts`), а тест-граница сверяет файл с живыми
 * исходниками — забытая область падает на сборке, а не выходит на экран
 * строкой `MISSING_MESSAGE`.
 *
 * Путь не узнан — отдаём словарь целиком (решает `namespacesForPathname`,
 * возвращая `null`). Это fail-open нарочно: тяжёлая страница честнее
 * сломанных подписей (правило капчи AR — «дверь не запираем»).
 *
 * **Срез годен только для первой загрузки, и это пришлось узнать опытом.**
 * Раскладка локали при клиентской навигации не перерисовывается: Next отдаёт
 * заново только изменившуюся часть дерева. Значит провайдер, стоящий в ней,
 * остаётся с набором той страницы, **с которой человек вошёл на сайт**, —
 * переход «Кабинет → Редактировать профиль» давал 48 путей ключей вместо
 * подписей, а главная → каталог — `scanner.open` на кнопке сканера (живой
 * замер 19.12.2026).
 *
 * `template.tsx` эту дыру не закрывает: документация Next говорит прямо —
 * «templates receive a unique key **for their own segment level**… navigations
 * within deeper segments do not remount higher-level templates», то есть
 * шаблон в `[locale]` перемонтируется только при смене языка (проверено живым
 * прогоном: 49 ключей остались на месте). Отдавать же один набор на все
 * страницы бессмысленно: объединение клиентских областей — 88 % словаря.
 *
 * Поэтому срез остаётся первой загрузке, а полный клиентский словарь
 * догружается следом одним кэшируемым файлом
 * (`src/components/i18n/messages-provider.tsx`).
 */

export type MessageTree = Record<string, unknown>;

/** Отрезки маршрута после локали, или `null` — путь локали не несёт. */
export function routeOfPathname(pathname: string): string[] | null {
  const path = pathname.split("?")[0].split("#")[0];
  const parts = path.split("/").filter(Boolean);
  if (parts.length === 0) return null;
  if (!(SUPPORTED_LOCALES as readonly string[]).includes(parts[0])) return null;
  return parts.slice(1);
}

const isDynamic = (seg: string) => seg.startsWith("[") && seg.endsWith("]");

/**
 * Шаблон маршрута для набора отрезков. Точное совпадение сильнее
 * динамического: `cabinet/companies/new` — своя страница, а не предприятие с
 * идентификатором `new`.
 */
export function matchRoute(
  segments: readonly string[],
  routes: Readonly<Record<string, readonly string[]>>,
): string | null {
  let best: string | null = null;
  let bestStatic = -1;
  for (const route of Object.keys(routes)) {
    const pattern = route === "" ? [] : route.split("/");
    if (pattern.length !== segments.length) continue;
    let ok = true;
    let staticCount = 0;
    for (let i = 0; i < pattern.length; i++) {
      if (isDynamic(pattern[i])) continue;
      if (pattern[i] !== segments[i]) {
        ok = false;
        break;
      }
      staticCount++;
    }
    if (ok && staticCount > bestStatic) {
      best = route;
      bestStatic = staticCount;
    }
  }
  return best;
}

/**
 * Куски словаря по списку областей.
 *
 * Корень (`products`) уезжает целиком; подобласть (`products.stock`) — только
 * своей веткой, если корень целиком никто на этой странице не просит.
 * Переводчик `useTranslations("products.stock")` физически не читает ничего
 * вне `products.stock`, поэтому срез по ветке точен. До 31.12.2026 подобласть
 * тянула корень целиком, и карточка монеты везла 76 КБ строк паспорта и
 * карточки монеты, из которых брала три ветки. Промах сканера здесь не
 * страшнее прежнего: полный словарь всё равно догружается следом
 * (`messages-provider.tsx`).
 */
export function pickNamespaces(
  messages: MessageTree,
  namespaces: readonly string[],
): MessageTree {
  const whole = new Set(namespaces.filter((ns) => !ns.includes(".")));
  const out: MessageTree = {};
  // короткие первыми: ветка, чей родитель уже взят, не пишется внутрь его копии
  // (та копия — сам общий словарь, и запись в неё портила бы его)
  const taken: string[] = [];
  for (const ns of [...namespaces].sort((a, b) => a.length - b.length)) {
    if (taken.some((t) => ns === t || ns.startsWith(t + "."))) continue;
    taken.push(ns);
    const path = ns.split(".");
    const root = path[0];
    if (!(root in messages)) continue;
    if (whole.has(root)) {
      out[root] = messages[root];
      continue;
    }
    // ветка: копируем путь до неё, саму ветку — как есть
    let src: unknown = messages;
    let dst: MessageTree = out;
    for (let i = 0; i < path.length; i++) {
      if (!src || typeof src !== "object" || !(path[i] in (src as MessageTree))) break;
      src = (src as MessageTree)[path[i]];
      if (i === path.length - 1) {
        dst[path[i]] = src;
      } else {
        const next = dst[path[i]];
        if (!next || typeof next !== "object") dst[path[i]] = {};
        dst = dst[path[i]] as MessageTree;
      }
    }
  }
  return out;
}

/**
 * Области словаря для адреса страницы, или `null` — «отдать весь словарь».
 *
 * `null` возвращается, когда путь неизвестен: нет локали (QR-адрес `/01/<GTIN>`
 * стандарта GS1 языкового отрезка не несёт), адрес не сошёлся ни с одним
 * шаблоном маршрута или заголовок пути до раскладки не доехал. Тяжёлая
 * страница честнее сломанных подписей.
 */
export function namespacesForPathname(
  pathname: string | null | undefined,
): string[] | null {
  if (!pathname) return null;
  const segments = routeOfPathname(pathname);
  if (!segments) return null;
  const route = matchRoute(segments, ROUTE_NAMESPACES);
  if (route === null) return null;
  return [...new Set([...BASE_NAMESPACES, ...(ROUTE_NAMESPACES[route] ?? [])])];
}

/** Корни словаря, которые уезжают в браузер на каждой странице. */
export function baseRoots(): string[] {
  return [...new Set(BASE_NAMESPACES.map((ns) => ns.split(".")[0]))];
}

/**
 * Корни, которые вообще могут понадобиться браузеру: базовые плюс все, что
 * просит хоть один маршрут. Серверные области (их 23 из 102 — `home`,
 * `markets`, `notify`, `login`…) сюда не входят: их никто не читает на клиенте.
 */
export function clientRoots(): string[] {
  const roots = new Set(baseRoots());
  for (const list of Object.values(ROUTE_NAMESPACES)) {
    for (const ns of list) roots.add(ns.split(".")[0]);
  }
  return [...roots];
}
