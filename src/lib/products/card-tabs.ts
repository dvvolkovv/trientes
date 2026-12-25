/**
 * Карточка товара в кабинете вкладками (ТЗ аналитика, «Путь продавца», «Админка
 * товаров для продавца»: «Карточка товара в вкладках вместо одной простыни»).
 *
 * До этого страница правки была одной лентой из двух десятков разделов: цена,
 * страны, опт, доступы, экспорт, участники, варианты, курсы, история — и
 * человек листал её, чтобы найти одно поле. Теперь разделы те же, меняется
 * только раскладка (приём профиля пятью вкладками, слайс IN).
 *
 * Вкладка живёт в адресе (`?tab=`): страница серверная, ссылку пересылают, и
 * полоса стадий (IQ) обязана вести прямо в нужную вкладку. Вкладка без единого
 * раздела не рисуется вовсе (правило BI), а чужое или скрытое значение читается
 * как первая видимая — не пустой экран (правило DC).
 */
export const PRODUCT_CARD_TABS = [
  "passport",
  "offer",
  "stock",
  "promo",
  "access",
  "compliance",
  "analytics",
  "history",
] as const;
export type ProductCardTab = (typeof PRODUCT_CARD_TABS)[number];

/** Есть ли во вкладке хоть один раздел — решает страница по тем же условиям, что рисует их. */
export type ProductCardTabFlags = Record<ProductCardTab, boolean>;

export function visibleCardTabs(flags: ProductCardTabFlags): ProductCardTab[] {
  return PRODUCT_CARD_TABS.filter((key) => flags[key]);
}

export function pickCardTab(raw: string | null | undefined, visible: ProductCardTab[]): ProductCardTab {
  const wanted = (PRODUCT_CARD_TABS as readonly string[]).includes(raw ?? "") ? (raw as ProductCardTab) : null;
  if (wanted && visible.includes(wanted)) return wanted;
  return visible[0] ?? "passport";
}

/** Адрес вкладки: первая («Паспорт») — без параметра, остальные — `?tab=`, плюс якорь раздела. */
export function cardTabHref(base: string, tab: ProductCardTab, anchor?: string): string {
  const q = tab === "passport" ? "" : `?tab=${tab}`;
  return `${base}${q}${anchor ? `#${anchor}` : ""}`;
}
