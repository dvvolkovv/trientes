/**
 * Черновик паспорта и публикация в облако Trientes (ТЗ WPP, раздел 9.1), слайс DH.
 *
 * Чистые правила без Prisma: что уходит наружу, что остаётся в кабинете, и можно ли
 * паспорт публиковать. Модерации у паспорта нет и тут — публикует сам продавец (решение
 * BB не отменяется); черновик это его собственное состояние, а не очередь.
 */
import { passportLevel, type LevelInput, type LevelMissing } from "@/lib/products/level";

/**
 * Версия правил, с которыми согласился подписавший. Страницы правил паспорта в проекте
 * ещё нет, и ссылка на неё была бы обманкой (правило BI) — но версию пишем сразу, чтобы
 * будущая страница могла сослаться на то, с чем человек согласился.
 */
export const PUBLISH_CONSENT_VERSION = "wpp-1";

/**
 * Что уходит в общее облако и что остаётся у предприятия — таблица ТЗ 9.1 данными, а не
 * прозой в вёрстке: у каждого ключа есть слова во всех языках, и это держит тест границы
 * (приём `tests/merchant-labels.test.ts`).
 */
export const CLOUD_FIELD_KEYS = [
  "identity",
  "attributes",
  "media",
  "documents",
  "history",
] as const;

export const KEPT_FIELD_KEYS = [
  "purchasePrice",
  "suppliers",
  "stock",
  "internal",
] as const;

export type CloudFieldKey = (typeof CLOUD_FIELD_KEYS)[number];
export type KeptFieldKey = (typeof KEPT_FIELD_KEYS)[number];

export type DraftGate = { publishedAt: Date | null };

export function isDraft(product: DraftGate): boolean {
  return product.publishedAt === null;
}

/**
 * Публиковать можно паспорт, взявший **первую ступень** DG: имя, категория, хотя бы один
 * кадр. В этом и смысл черновика — чтобы в общее облако не уходило то, к чему другому
 * продавцу нечего подключать. Выше L1 не требуем: ТЗ прямо разрешает публиковать с
 * минимумом и показывать, что дальше.
 */
export function publishReadiness(input: LevelInput): { ready: boolean; missing: LevelMissing[] } {
  const missing = passportLevel(input).byLevel[1];
  return { ready: missing.length === 0, missing };
}
