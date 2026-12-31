import { Prisma } from "@prisma/client";

export const Dec = Prisma.Decimal;
export type Dec = Prisma.Decimal;

/** Сумма строкой или числом: точка, без знака, без экспоненты. */
export function parseAmount(raw: unknown): Dec | null {
  const s = typeof raw === "number" ? (Number.isFinite(raw) ? String(raw) : "") : typeof raw === "string" ? raw.trim() : "";
  if (!/^\d{1,24}(\.\d{1,18})?$/.test(s)) return null;
  return new Dec(s);
}

export function places(d: Dec): number {
  return d.decimalPlaces();
}

/** Оценка в валюте учёта: округление половины вверх до знаков валюты. */
export function roundTo(d: Dec, dp: number): Dec {
  return d.toDecimalPlaces(dp, Dec.ROUND_HALF_UP);
}

export function sum(xs: readonly Dec[]): Dec {
  return xs.reduce((a, b) => a.plus(b), new Dec(0));
}
