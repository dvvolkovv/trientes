/**
 * Профиль пятью вкладками (этап 2 ТЗ аналитика, прототип пути гостя 24.12,
 * экран 13). Все прежние поля остаются, меняется только раскладка: одна
 * длинная страница из семи разделов превратилась в пять вкладок.
 *
 * Вкладка живёт в адресе (`?tab=`), а не в состоянии браузера: страница
 * серверная, ссылку пересылают, и выбранная вкладка обязана пережить
 * перезагрузку. Чужое значение — «Карточка», а не пустой экран (правило DC).
 */
export const PROFILE_TABS = ["card", "pro", "security", "settings", "data"] as const;
export type ProfileTab = (typeof PROFILE_TABS)[number];

export function parseProfileTab(raw: string | null | undefined): ProfileTab {
  return (PROFILE_TABS as readonly string[]).includes(raw ?? "") ? (raw as ProfileTab) : "card";
}

/**
 * Прежние якоря страницы. Ими полны письма, закладки и перенаправления
 * `/settings` → `#settings`, и каждый обязан привести в свою вкладку: иначе
 * старая ссылка открыла бы «Карточку» без нужного раздела.
 */
export const PROFILE_SECTION_TAB: Record<string, ProfileTab> = {
  profile: "card",
  person: "card",
  settings: "settings",
  notifications: "settings",
  security: "security",
  data: "data",
};

export function profileHref(locale: string, section: keyof typeof PROFILE_SECTION_TAB): string {
  const tab = PROFILE_SECTION_TAB[section];
  const q = tab === "card" ? "" : `?tab=${tab}`;
  return `/${locale}/cabinet/profile${q}#${section}`;
}
