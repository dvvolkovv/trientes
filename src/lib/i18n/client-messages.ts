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
 * Куски словаря по списку областей. Подобласть (`common.a11y`) тянет свою
 * область целиком: резать дерево глубже значило бы собирать его обратно в
 * браузере и ошибиться там, где у области есть общий кусок.
 */
export function pickNamespaces(
  messages: MessageTree,
  namespaces: readonly string[],
): MessageTree {
  const out: MessageTree = {};
  for (const ns of namespaces) {
    const root = ns.split(".")[0];
    if (root in messages) out[root] = messages[root];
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
