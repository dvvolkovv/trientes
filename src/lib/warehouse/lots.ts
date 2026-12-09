/**
 * Партии, серии и срок годности — чистые правила, без Prisma. Спека
 * `docs/superpowers/specs/2026-12-09-wpp-stock-lots-expiry-design.md`.
 *
 * Два решения живут здесь, и остальной код опирается на них:
 *
 * 1. **Ключ остатка — строка, а не nullable-колонка** (`stockKey`): `NULL` в `UNIQUE` у
 *    Postgres ничего не держит, и `upsert` по тройке с nullable завёл бы второй «остаток
 *    без партии». Автор ключа один — эта функция.
 * 2. **«Без срока» — далёкая дата, а не `NULL`** (`NO_EXPIRY`): остаток читают
 *    тринадцать мест, и `OR` в каждом означал бы, что забытое место тихо продаёт
 *    просрочку (дефект класса BX). Снимок даёт одно условие `availableStockWhere` и
 *    готовый порядок FEFO.
 */
import { hasLink } from "@/lib/promos/rules";

/** Срок, который не наступит: снимок остатка без партии и партии без срока годности. */
export const NO_EXPIRY = new Date("9999-12-31T00:00:00.000Z");

/** Код партии печатается в чеке покупателю — значит это короткая строка, а не текст. */
export const LOT_CODE_MAX = 40;
/** Живых партий на товар у одного предприятия. Сторож, а не норма. */
export const MAX_LOTS_PER_PRODUCT = 300;
/** За сколько дней до срока партия считается истекающей — для подсказки и события. */
export const EXPIRY_SOON_DAYS = 14;

/**
 * Остаток, которым можно торговать, условием запроса — та же мысль, что `SELLABLE_OFFER`:
 * правило одно, а условие его ускорение. Просроченная партия наличием не является.
 */
export function availableStockWhere(now: Date = new Date()) {
  return { expiresAt: { gt: now } } as const;
}

/** Третье поле ключа остатка. Пусто — остаток без партии. */
export function stockKey(lotId: string | null | undefined): string {
  return lotId ?? "";
}

/** Снимок срока в строке остатка: «без срока» это дата, которая не наступит. */
export function expirySnapshot(expiresAt: Date | null | undefined): Date {
  return expiresAt ?? NO_EXPIRY;
}

export type LotState = "live" | "soon" | "expired";

/**
 * Состояние партии выводится из срока, а не хранится: иначе его пришлось бы ежедневно
 * пересчитывать прогоном, а прогон может не состояться (правило AS об истёкшем праве).
 */
export function lotState(
  lot: { expiresAt: Date | null },
  now: Date = new Date(),
  soonDays: number = EXPIRY_SOON_DAYS,
): LotState {
  if (!lot.expiresAt) return "live";
  if (lot.expiresAt.getTime() <= now.getTime()) return "expired";
  return lot.expiresAt.getTime() - now.getTime() <= soonDays * 86_400_000 ? "soon" : "live";
}

export type LotInput = { code: string; expiresAt: Date | null; producedAt: Date | null; note: string | null };
export type LotReason =
  | "code_required"
  | "code_too_long"
  | "code_has_link"
  | "code_taken"
  | "produced_after_expiry"
  | "too_many";

type Ok = { ok: true; value: { code: string; expiresAt: Date | null; producedAt: Date | null; note: string | null } };
type Bad<R extends string> = { ok: false; reason: R };

/**
 * Код партии — свободная строка: в мире их пишут и буквами, и датой, и номером смены, а
 * своя таблица форматов отстала бы в тот же месяц (разборы DR о ставках и BN о синтаксисе
 * OSM). Проверяем длину, управляющие знаки и ссылку: код печатается в чеке, и за ссылку в
 * нём отвечали бы мы (правило BG).
 *
 * Срок в прошлом **законен**: привезли уже просроченное — это факт, который надо записать
 * и списать, а не скрыть.
 */
export function validateLot(input: LotInput, ctx: { codes: readonly string[]; liveCount: number }): Ok | Bad<LotReason> {
  const code = input.code.trim().replace(/\s+/g, " ");
  if (!code) return { ok: false, reason: "code_required" };
  if (code.length > LOT_CODE_MAX) return { ok: false, reason: "code_too_long" };
  if (/[\u0000-\u001f\u007f]/.test(code)) return { ok: false, reason: "code_required" };
  if (hasLink(code)) return { ok: false, reason: "code_has_link" };
  if (ctx.codes.some((c) => c.toLowerCase() === code.toLowerCase())) return { ok: false, reason: "code_taken" };
  if (ctx.liveCount >= MAX_LOTS_PER_PRODUCT) return { ok: false, reason: "too_many" };
  if (input.producedAt && input.expiresAt && input.producedAt.getTime() > input.expiresAt.getTime()) {
    return { ok: false, reason: "produced_after_expiry" };
  }
  return {
    ok: true,
    value: { code, expiresAt: input.expiresAt, producedAt: input.producedAt, note: input.note?.trim() || null },
  };
}

/**
 * Нужна ли движению партия. Включённый у предложения учёт требует её у прихода, расхода и
 * перемещения; поправка — нет: пересчёт вправе обнаружить дыру и в остатке без партии.
 */
export function lotRequired(kind: "RECEIPT" | "ISSUE" | "TRANSFER" | "ADJUST", lotTracking: boolean): boolean {
  return lotTracking && kind !== "ADJUST";
}

export type LotStockRow = { lotId: string | null; code: string | null; expiresAt: Date | null; qty: number };

/**
 * FEFO — **подсказка**, а не закон: первой уходит партия с ближайшим сроком, бессрочные
 * последними. Выбрать другую вправе и кассир, и кладовщик: товар у них в руках, а у нас
 * только запись. Просроченное в подсказку не идёт (его нельзя продать), пустые остатки
 * тоже.
 */
export function pickFefo(rows: readonly LotStockRow[], now: Date = new Date()): LotStockRow | null {
  const live = rows.filter((r) => r.qty > 0 && lotState(r, now) !== "expired");
  if (live.length === 0) return null;
  return [...live].sort((a, b) => {
    const ax = a.expiresAt?.getTime() ?? NO_EXPIRY.getTime();
    const bx = b.expiresAt?.getTime() ?? NO_EXPIRY.getTime();
    if (ax !== bx) return ax - bx;
    return (a.code ?? "").localeCompare(b.code ?? "");
  })[0];
}

/** Остаток, которым можно торговать: просроченные партии в него не входят. */
export function availableQty(rows: readonly LotStockRow[], now: Date = new Date()): number {
  return rows.reduce((sum, r) => (lotState(r, now) === "expired" ? sum : sum + r.qty), 0);
}

/** Просроченный остаток — своё число: продавец видит его в кабинете и списывает сам. */
export function expiredQty(rows: readonly LotStockRow[], now: Date = new Date()): number {
  return rows.reduce((sum, r) => (lotState(r, now) === "expired" ? sum + r.qty : sum), 0);
}
