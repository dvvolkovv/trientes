import type { LineIconName } from "@/lib/ui/line-icons";

/**
 * Нижняя панель вкладок на телефоне (слайс GW, ТЗ «Мобильная версия», п. 2).
 *
 * Набор **один**, а не два, и в нём ровно то, что в проекте существует. ТЗ называет
 * два несовместимых набора: «Карта · Поиск · Скан · Кошелёк · Кабинет» и «Карта ·
 * Каталог · Обмен · Сообщения · Профиль». Кошелька в проекте нет (BD, CK), единой
 * ленты сообщений нет и шестой моделью она не заводится (BP, BQ, DB, DN, ED, FF),
 * отдельной страницы поиска нет — поиск живёт в каталоге и в шапке.
 *
 * **Центральной кнопки «Сканировать» здесь нет**, и это не забывчивость: сканера QR
 * в проекте нет вовсе, билет, абонемент, чек и рекомендацию читает штатная камера
 * телефона (решения DI, DJ, CK, GI). Кнопка, за которой нет действия, — обманка
 * (правило BI); она появится вместе со сканером.
 *
 * **Своего набора у продавца нет:** у предприятия есть свой кабинет с группами (BM) и
 * составом разделов от видов деятельности (GS), и вторая панель рядом с ними означала
 * бы два меню об одном (болезнь AU). Пятая вкладка ведёт в кабинет, где стоит
 * переключатель контекста (GC).
 */
export type BottomTabKey =
  | "map"
  | "catalogue"
  | "exchange"
  | "crypto"
  | "notifications"
  | "cabinet"
  | "login";

export type BottomTab = {
  key: BottomTabKey;
  icon: LineIconName;
  /** Ключ подписи в области `common.tabs`. */
  label: BottomTabKey;
  /** Внешний адрес (обмен живёт отдельной выкладкой) рисуется обычной ссылкой. */
  external?: true;
};

const MAP: BottomTab = { key: "map", icon: "pin", label: "map" };
const CATALOGUE: BottomTab = { key: "catalogue", icon: "basket", label: "catalogue" };
const EXCHANGE: BottomTab = { key: "exchange", icon: "swap", label: "exchange", external: true };

/** Гость: пятая вкладка — вход, а не «профиль», которого у него нет. */
export const GUEST_TABS: readonly BottomTab[] = [
  MAP,
  CATALOGUE,
  EXCHANGE,
  { key: "crypto", icon: "trend", label: "crypto" },
  { key: "login", icon: "user", label: "login" },
];

/**
 * Вошедший: вместо «Крипто» — общий поток уведомлений (GH).
 *
 * Значка непрочитанного на вкладке нет намеренно: он потребовал бы запроса в базу на
 * каждой странице сайта ради точки (дефект производительности AD). Число стоит на
 * плитке ленты в кабинете.
 */
export const USER_TABS: readonly BottomTab[] = [
  MAP,
  CATALOGUE,
  EXCHANGE,
  { key: "notifications", icon: "bell", label: "notifications" },
  { key: "cabinet", icon: "user", label: "cabinet" },
];

export function tabsFor(signedIn: boolean): readonly BottomTab[] {
  return signedIn ? USER_TABS : GUEST_TABS;
}

/**
 * Адрес вкладки. Обмен приходит готовым (`dexHref`): он живёт отдельной выкладкой и
 * собирается своим правилом, второго здесь не заводим.
 */
export function tabHref(
  tab: BottomTab,
  locale: string,
  exchangeHref: string,
  currentPath: string,
): string {
  switch (tab.key) {
    case "map":
      return `/${locale}/crypto-map`;
    case "catalogue":
      return `/${locale}/products`;
    case "exchange":
      return exchangeHref;
    case "crypto":
      return `/${locale}`;
    case "notifications":
      return `/${locale}/cabinet/notifications`;
    case "cabinet":
      return `/${locale}/cabinet`;
    case "login":
      // Войти и вернуться туда же, откуда позвали (правило `safeNext`).
      return `/${locale}/login?next=${encodeURIComponent(currentPath)}`;
  }
}

/**
 * Активна ли вкладка для текущего адреса.
 *
 * Главная активна только при точном совпадении: иначе она была бы активна всегда,
 * будучи префиксом любого адреса локали. Кабинет не считается активным на ленте
 * уведомлений — у неё своя вкладка, и подсвеченными были бы две.
 */
export function activeTab(
  tabs: readonly BottomTab[],
  locale: string,
  pathname: string,
): BottomTabKey | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  const home = `/${locale}`;
  const notifications = `/${locale}/cabinet/notifications`;
  for (const tab of tabs) {
    if (tab.key === "exchange") continue;
    if (tab.key === "crypto") {
      if (path === home) return "crypto";
      continue;
    }
    if (tab.key === "login") continue;
    if (tab.key === "notifications") {
      if (path === notifications) return "notifications";
      continue;
    }
    if (tab.key === "cabinet") {
      if (path === notifications) continue;
      if (path === `/${locale}/cabinet` || path.startsWith(`/${locale}/cabinet/`)) {
        return "cabinet";
      }
      continue;
    }
    if (tab.key === "map") {
      if (path === `/${locale}/crypto-map`) return "map";
      continue;
    }
    if (tab.key === "catalogue") {
      if (path === `/${locale}/products` || path.startsWith(`/${locale}/products/`)) {
        return "catalogue";
      }
      if (path.startsWith(`/${locale}/product/`)) return "catalogue";
      continue;
    }
  }
  return null;
}
