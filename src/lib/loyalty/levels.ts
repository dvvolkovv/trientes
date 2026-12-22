/**
 * Лестница уровней клиента — одна на всю сеть. Спека
 * `docs/superpowers/specs/2026-11-19-loyalty-rates-levels-design.md` (слайс BD) и
 * `…/2026-12-22-loyalty-admin-design.md` (слайс IE).
 *
 * Уровень — свойство платформы, а не магазина: кэшбэк тратится по всей сети, и своя
 * лестница у каждого магазина означала бы, что покупатель не может назвать свой уровень,
 * не открыв тридцать карточек.
 *
 * Уровень даёт **надбавку платформы** в процентных пунктах, а не множитель к ставке
 * продавца: множитель — чужие деньги, за «×1,2» платил бы тот, кого не спросили.
 *
 * С слайса IE ступени живут в базе и правятся владельцем; набор ниже остался **запасом**
 * на случай пустой таблицы (fail-open, приём GS) и умолчанием для тестов. Порог выражен
 * в валюте программы (`LoyaltyProgram.currency`), а не в долларах: пересчёта по нашему
 * курсу нет (запрет BC, AV).
 */
export type LoyaltyTier = {
  /** Ключ ступени; у родных четырёх по нему берутся слова интерфейса. */
  key: string;
  /** Название от владельца. Пусто — слова из переводов по ключу. */
  title?: string | null;
  /** Оборот в сети, с которого ступень достигнута, в валюте программы. */
  minTurnover: number;
  /** Надбавка платформы к ставке продавца, в процентных пунктах. */
  bonusPercent: number;
};

export const DEFAULT_LEVELS: readonly LoyaltyTier[] = [
  { key: "base", minTurnover: 0, bonusPercent: 0 },
  { key: "silver", minTurnover: 500, bonusPercent: 0.25 },
  { key: "gold", minTurnover: 5_000, bonusPercent: 0.5 },
  { key: "platinum", minTurnover: 25_000, bonusPercent: 1 },
];

export type LevelStanding = {
  level: LoyaltyTier;
  /** Следующая ступень, если она есть. */
  next: LoyaltyTier | null;
  /**
   * Считали ли мы оборот вообще. `false` — у человека нет ни одного чека в валюте
   * программы: экран обязан сказать «оборот ещё не считается», а не «0», иначе мы
   * заявляем измерение, которого не было.
   */
  measured: boolean;
};

/** Порядок ступеней — по порогу. Пустой набор читается как запасной (fail-open). */
export function sortTiers(tiers: readonly LoyaltyTier[]): LoyaltyTier[] {
  const list = tiers.length > 0 ? [...tiers] : [...DEFAULT_LEVELS];
  return list.sort((a, b) => a.minTurnover - b.minTurnover);
}

export function levelFor(
  turnover: number | null,
  tiers: readonly LoyaltyTier[] = DEFAULT_LEVELS,
): LevelStanding {
  const list = sortTiers(tiers);
  const measured = typeof turnover === "number" && Number.isFinite(turnover) && turnover >= 0;
  const value = measured ? (turnover as number) : 0;
  let index = 0;
  for (let i = 0; i < list.length; i += 1) {
    if (value >= list[i].minTurnover) index = i;
  }
  return { level: list[index], next: list[index + 1] ?? null, measured };
}

/** Родные ступени знают свои слова в переводах; заведённая владельцем — нет. */
export const NATIVE_LEVEL_KEYS = ["base", "silver", "gold", "platinum"] as const;
export function isNativeLevelKey(key: string): boolean {
  return (NATIVE_LEVEL_KEYS as readonly string[]).includes(key);
}
