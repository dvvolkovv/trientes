/**
 * Правила админки лояльности (слайс IE) — чистые, без Prisma.
 *
 * Пределы берутся импортом у соседей: валюты — те же `OFFER_CURRENCIES`, что у цены
 * предложения (EI), надбавка — те же границы, что у ставки кэшбэка (BD). Второй список
 * тех же чисел разошёлся бы с первым (болезнь AU).
 */
import { OFFER_CURRENCIES, parseAmount } from "@/lib/products/offers-rules";
import { TURNOVER_DAYS_MAX, TURNOVER_DAYS_MIN } from "@/lib/loyalty/program";
import type { LoyaltyTier } from "@/lib/loyalty/levels";

export type ProgramReason = "currency_invalid" | "days_invalid";
export type LevelReason =
  | "key_invalid"
  | "key_taken"
  | "min_invalid"
  | "bonus_invalid"
  | "min_taken"
  | "base_required";

export type ProgramInput = { currency: string; turnoverDays: number };

export function parseProgram(raw: {
  currency: string;
  days: string;
}): { ok: true; value: ProgramInput } | { ok: false; reason: ProgramReason } {
  if (!(OFFER_CURRENCIES as readonly string[]).includes(raw.currency)) {
    return { ok: false, reason: "currency_invalid" };
  }
  const days = Number((raw.days ?? "").trim());
  if (!Number.isInteger(days) || days < TURNOVER_DAYS_MIN || days > TURNOVER_DAYS_MAX) {
    return { ok: false, reason: "days_invalid" };
  }
  return { ok: true, value: { currency: raw.currency, turnoverDays: days } };
}

/** Ключ ступени: его видно в адресе и в выгрузках, поэтому только латиница и дефис. */
export function parseLevelKey(raw: string): string | null {
  const key = (raw ?? "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,23}$/.test(key)) return null;
  return key;
}

/** Порог может быть нулём: нижняя ступень начинается с нуля по построению. */
export function parseThreshold(raw: string): number | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  if (text === "0") return 0;
  const parsed = parseAmount(text);
  if (parsed === null || parsed < 0) return null;
  return parsed;
}

/** Надбавка в процентных пунктах. Ноль законен: ступень без надбавки — это ступень. */
export function parseBonus(raw: string): number | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  if (text === "0") return 0;
  const parsed = parseAmount(text);
  if (parsed === null || parsed < 0 || parsed > 100) return null;
  return parsed;
}

export type LevelInput = { key: string; title: string | null; minTurnover: number; bonusPercent: number };

export function parseLevel(
  raw: { key: string; title: string; min: string; bonus: string },
  others: readonly LoyaltyTier[],
): { ok: true; value: LevelInput } | { ok: false; reason: LevelReason } {
  const key = parseLevelKey(raw.key);
  if (!key) return { ok: false, reason: "key_invalid" };
  const minTurnover = parseThreshold(raw.min);
  if (minTurnover === null) return { ok: false, reason: "min_invalid" };
  const bonusPercent = parseBonus(raw.bonus);
  if (bonusPercent === null) return { ok: false, reason: "bonus_invalid" };
  // Два порога на одно число означали бы две ступени, между которыми нельзя выбрать.
  if (others.some((o) => o.key !== key && o.minTurnover === minTurnover)) {
    return { ok: false, reason: "min_taken" };
  }
  const title = (raw.title ?? "").trim();
  return { ok: true, value: { key, title: title ? title.slice(0, 60) : null, minTurnover, bonusPercent } };
}

/**
 * Лестница обязана начинаться с нуля: иначе у человека без покупок нет уровня вовсе, и
 * `levelFor` отдавал бы первую ступень, которой он не достиг (правило BD — не заявляем
 * того, чего не измерили).
 */
export function ladderStartsAtZero(tiers: readonly LoyaltyTier[]): boolean {
  if (tiers.length === 0) return false;
  return tiers.some((t) => t.minTurnover === 0);
}
