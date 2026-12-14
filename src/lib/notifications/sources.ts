/**
 * Источники уведомлений — метка, с которой запись ложится в общий поток человека
 * (ТЗ универсального профиля: «Уведомления приходят из всех контекстов в общий
 * поток с меткой источника»).
 *
 * Реестр в коде, а не в базе: ключу нужны слова на тринадцати языках, и строка из
 * базы вышла бы на экран пустой — та же развилка, что у справочника рубрик DX и у
 * видов событий CO.
 *
 * Срочность — свойство источника, а не вызова: безопасность и деньги идут человеку
 * всегда, остальное подчиняется его тихим часам и дневному пределу. Тихие часы,
 * которые прячут «ваш платёж не прошёл», опаснее ночного звонка.
 */

export const NOTIFY_SOURCES = [
  "account",
  "alerts",
  "orders",
  "messages",
  "work",
  "market",
  "company",
  "compliance",
  "promos",
  "platform",
] as const;

export type NotifySource = (typeof NOTIFY_SOURCES)[number];

/** Источники, которые не глушатся ни тихими часами, ни дневным пределом. */
export const URGENT_SOURCES: readonly NotifySource[] = ["account", "orders"];

export function isUrgentSource(source: NotifySource): boolean {
  return URGENT_SOURCES.includes(source);
}

export function isNotifySource(raw: unknown): raw is NotifySource {
  return typeof raw === "string" && (NOTIFY_SOURCES as readonly string[]).includes(raw);
}

/** Знак источника в ленте. Один символ: растр и svg чужого хоста тут не нужны. */
export const SOURCE_ICON: Record<NotifySource, string> = {
  account: "🔐",
  alerts: "🔔",
  orders: "🧾",
  messages: "✉️",
  work: "🧰",
  market: "🪙",
  company: "🏢",
  compliance: "📨",
  promos: "📣",
  platform: "🛡️",
};

/** Полный путь строки перевода для подписи источника. */
export function sourceLabelKey(source: NotifySource): string {
  return `notifications.source.${source}`;
}
