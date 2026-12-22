/**
 * Чтение настроек программы лояльности (слайс IE).
 *
 * Строк нет — отвечаем запасным набором из кода: выкладка не должна отнимать лестницу у
 * кабинета покупателя (fail-open, приём GS). Одна строка настройки (`id = "program"`) —
 * у программы один набор правил на сеть, и вторая строка означала бы две лестницы.
 */
import { prisma } from "@/lib/prisma";
import { DEFAULT_LEVELS, type LoyaltyTier, sortTiers } from "@/lib/loyalty/levels";

export type LoyaltyProgramSettings = {
  /** Валюта программы: в оборот идут только чеки в ней (CK, CL, EI). */
  currency: string;
  /** Скользящее окно оборота в сутках. */
  turnoverDays: number;
};

export const PROGRAM_ID = "program";
export const DEFAULT_PROGRAM: LoyaltyProgramSettings = { currency: "EUR", turnoverDays: 365 };

/** Пределы окна: сутки — нижняя граница, десять лет — верхняя (сторож, а не норма). */
export const TURNOVER_DAYS_MIN = 1;
export const TURNOVER_DAYS_MAX = 3650;

export async function readLoyaltyProgram(): Promise<LoyaltyProgramSettings> {
  const row = await prisma.loyaltyProgram.findUnique({
    where: { id: PROGRAM_ID },
    select: { currency: true, turnoverDays: true },
  });
  if (!row) return DEFAULT_PROGRAM;
  return { currency: row.currency, turnoverDays: row.turnoverDays };
}

export async function readLoyaltyLevels(): Promise<LoyaltyTier[]> {
  const rows = await prisma.loyaltyLevel.findMany({
    orderBy: { minTurnover: "asc" },
    select: { key: true, title: true, minTurnover: true, bonusPercent: true },
  });
  if (rows.length === 0) return sortTiers(DEFAULT_LEVELS);
  return sortTiers(
    rows.map((r) => ({
      key: r.key,
      title: r.title,
      minTurnover: Number(r.minTurnover),
      bonusPercent: Number(r.bonusPercent),
    })),
  );
}
