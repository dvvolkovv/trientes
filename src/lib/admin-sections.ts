/**
 * Разделы админки одним списком — и для полосы кнопок в шапке, и для плиток
 * очередей, и для страницы «Вид разделов». Своя копия такого списка в проекте
 * уже однажды отставала (список локалей, уборка AU), поэтому список один.
 *
 * Цвет контура назначается ключу раздела, а не месту показа: кнопка `coinCards`
 * в шапке и плитка `coinCards` в очередях — один раздел, и цвет у него один.
 */

export type AdminSectionKey = (typeof ADMIN_SECTIONS)[number]["key"];

/**
 * `labelKey` — путь внутри пространства переводов `admin`. У разделов, которые
 * есть и закладкой, и очередью, подпись берётся из `tabs`: она там же, где
 * раздел впервые встречает глаз.
 */
export const ADMIN_SECTIONS = [
  { key: "inbox", labelKey: "tabs.inbox" },
  { key: "queues", labelKey: "tabs.queues" },
  // Страница уведомлений в полосе разделов не рисуется (колокольчик в шапке), но
  // раздел у неё есть: ему принадлежат цвет и подсветка группы.
  { key: "notifications", labelKey: "bell.title" },
  { key: "staff", labelKey: "tabs.staff" },
  { key: "requests", labelKey: "tabs.requests" },
  { key: "coinCards", labelKey: "tabs.coinCards" },
  { key: "business", labelKey: "tabs.business" },
  { key: "fintech", labelKey: "tabs.fintech" },
  { key: "exchanges", labelKey: "tabs.exchanges" },
  { key: "coins", labelKey: "tabs.coins" },
  { key: "rubrics", labelKey: "tabs.rubrics" },
  { key: "countryProfiles", labelKey: "tabs.countryProfiles" },
  { key: "users", labelKey: "tabs.users" },
  { key: "audit", labelKey: "tabs.audit" },
  { key: "analytics", labelKey: "tabs.analytics" },
  { key: "appearance", labelKey: "appearance.title" },
  // Программа лояльности (слайс IE): раздел владельца в группе «Деньги».
  { key: "loyalty", labelKey: "tabs.loyalty" },
  // Админка продаж Trientes Books (слайс KO).
  { key: "books", labelKey: "tabs.books" },
  { key: "companies", labelKey: "queues.names.companies" },
  { key: "points", labelKey: "queues.names.points" },
  { key: "kyb", labelKey: "queues.names.kyb" },
  { key: "coinRequests", labelKey: "queues.names.coinRequests" },
  { key: "pointReports", labelKey: "queues.names.pointReports" },
  { key: "products", labelKey: "queues.names.products" },
  { key: "ads", labelKey: "queues.names.ads" },
  { key: "domainClaims", labelKey: "queues.names.domainClaims" },
  { key: "mediaClaims", labelKey: "queues.names.mediaClaims" },
  { key: "support", labelKey: "queues.names.support" },
  // Возвраты и споры (слайс HN): своя очередь, свой цвет контура.
  { key: "disputes", labelKey: "queues.names.disputes" },
  // Сигналы AML (слайс IV): своя очередь, свой цвет контура.
  { key: "aml", labelKey: "queues.names.aml" },
  // Смена кошелька (слайс IZ): своя очередь, свой цвет контура.
  { key: "payouts", labelKey: "queues.names.payouts" },
] as const satisfies readonly { key: string; labelKey: string }[];

/** Ключи реестра для проверки на запись и чтение. */
const SECTION_KEYS = new Set<string>(ADMIN_SECTIONS.map((s) => s.key));

export function isAdminSectionKey(value: unknown): value is AdminSectionKey {
  return typeof value === "string" && SECTION_KEYS.has(value);
}

/**
 * Путь подписи раздела внутри пространства `admin`. Подпись у раздела одна: в
 * полосе закладок, в палитре и в заголовке экрана — иначе «Вид разделов» и
 * «Цвета разделов» разъехались бы двумя именами одной вещи (болезнь BQ).
 */
export function adminSectionLabelKey(key: string): string {
  return ADMIN_SECTIONS.find((s) => s.key === key)?.labelKey ?? `tabs.${key}`;
}
