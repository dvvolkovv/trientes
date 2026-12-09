/**
 * Проверка партии по метке на упаковке (ТЗ WPP 13А.1, слайс FA) — чистые правила, без
 * Prisma. Спека `docs/superpowers/specs/2026-12-09-wpp-package-label-lot-check-design.md`.
 *
 * Человек сканирует код с банки и задаёт **один** вопрос: моя ли это партия. Слайс EZ
 * отзывает партии по кодам производителя, EY держит срок годности у строки продавца — и
 * здесь эти два разных факта сводятся в один ответ.
 *
 * Два решения живут тут:
 *
 * 1. **«Не знаем» — не «всё в порядке».** Партии с таким кодом у нас может не быть вовсе:
 *    учёт партий включается по желанию (EY). Выдать молчание данных за безопасность
 *    нельзя — цена ошибки здоровье.
 * 2. **Срок показывается только когда он один.** Один код у двух продавцов бывает с
 *    разными сроками; «вероятный» срок — выдумка (правило BD), и тогда ответ отправляет к
 *    упаковке.
 */
import { lotCodeRecalled, type RecallMode, type RecallScope } from "@/lib/products/lifecycle";
import { LOT_CODE_MAX } from "@/lib/warehouse/lots";

/** Имя параметра адреса. Его ставит маршрут GS1 и печатает этикетка партии. */
export const LOT_QUERY = "lot";

export type LotCheckRow = { expiresAt: Date | null };

export type RecallFacts = {
  mode: RecallMode;
  scope: RecallScope;
  codes: readonly string[];
  reason: string;
  instruction: string;
} | null;

export type LotExpiry =
  /** Строк партии нет — о сроке мы не знаем ничего. */
  | { kind: "unknown" }
  /** Строки есть, срок не указан ни у одной: бессрочный товар. */
  | { kind: "none" }
  | { kind: "live"; date: Date }
  | { kind: "expired"; date: Date }
  /** Продавцы указали разные сроки: смотреть надо упаковку, а не наш экран. */
  | { kind: "mixed" };

export type LotCheckView = {
  code: string;
  known: boolean;
  /** Партия попадает в живой отзыв: либо отозваны все выпуски, либо назван её код. */
  recalled: boolean;
  recall: { mode: RecallMode; reason: string; instruction: string } | null;
  /** Отзыв есть, но не про эту партию — человек обязан услышать и это. */
  otherRecall: boolean;
  expiry: LotExpiry;
};

/**
 * Код из адреса. Чужая строка приходит от сканера и от руки, поэтому обрезаем пробелы и
 * длину тем же пределом, что у самой партии (EY), а управляющие знаки отвергаем целиком:
 * такого кода не бывает, а печатать его на экране незачем.
 */
export function normalizeLotQuery(raw: unknown): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return null;
  const code = value.trim().replace(/\s+/g, " ");
  if (!code || code.length > LOT_CODE_MAX) return null;
  if (/[\u0000-\u001f\u007f]/.test(code)) return null;
  return code;
}

export function lotCheck(input: {
  code: string;
  lots: readonly LotCheckRow[];
  recall: RecallFacts;
  now?: Date;
}): LotCheckView {
  const now = input.now ?? new Date();
  const recall = input.recall;
  const recalled = !!recall && (recall.scope === "ALL" || lotCodeRecalled(input.code, recall.codes));

  return {
    code: input.code,
    known: input.lots.length > 0,
    recalled,
    recall:
      recalled && recall
        ? { mode: recall.mode, reason: recall.reason, instruction: recall.instruction }
        : null,
    otherRecall: !!recall && !recalled,
    expiry: expiryOf(input.lots, now),
  };
}

function expiryOf(lots: readonly LotCheckRow[], now: Date): LotExpiry {
  if (lots.length === 0) return { kind: "unknown" };
  const stamps = new Set<number>();
  let withoutDate = 0;
  for (const lot of lots) {
    if (lot.expiresAt) stamps.add(lot.expiresAt.getTime());
    else withoutDate += 1;
  }
  if (stamps.size === 0) return { kind: "none" };
  // Смесь «срок указан» и «не указан» — то же расхождение: наш экран тут не судья.
  if (stamps.size > 1 || withoutDate > 0) return { kind: "mixed" };
  const date = new Date([...stamps][0]);
  return date.getTime() <= now.getTime() ? { kind: "expired", date } : { kind: "live", date };
}
