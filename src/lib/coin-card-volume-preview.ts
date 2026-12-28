import type { DeclaredVolume } from "@/lib/coin-card-declared-volume";

/**
 * Предпросмотр «живого» заявленного оборота для команды платформы
 * (просьба владельца 28.12.2026). Видят его только вошедшие сотрудники и
 * владельцы — посетителю отдаются сохранённые числа как есть. Колебание —
 * ±10 % вокруг сохранённого значения, своё на каждый час и каждую валюту,
 * детерминированное: в пределах часа число одно, сколько ни обновляй.
 */
export const PREVIEW_SWING = 0.1;
const HOUR_MS = 3_600_000;

function unit(seed: string): number {
  // FNV-1a → [0, 1).
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h / 0x1_0000_0000;
}

export function previewDeclaredVolume(
  view: DeclaredVolume | null,
  now: Date = new Date(),
): DeclaredVolume | null {
  if (!view) return null;
  const hour = Math.floor(now.getTime() / HOUR_MS);
  return {
    at: new Date(hour * HOUR_MS),
    legs: view.legs.map((leg) => {
      const f = 1 + PREVIEW_SWING * (unit(`${hour}:${leg.currency}`) * 2 - 1);
      return { currency: leg.currency, amount: Math.round(leg.amount * f * 100) / 100 };
    }),
  };
}
