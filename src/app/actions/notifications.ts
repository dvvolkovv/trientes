"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { isKnownTimezone, canonicalTimezone } from "@/lib/timezones";
import { parseClock, parseDailyLimit } from "@/lib/notifications/rules";

async function requireUserId(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

/** Открытие ленты и есть прочтение: лента личная, и второго нажатия она не стоит. */
export async function markFeedRead() {
  const userId = await requireUserId();
  if (!userId) return { ok: false as const, reason: "unauth" as const };
  const now = new Date();
  await prisma.userNotification.updateMany({
    where: { userId, readAt: null },
    data: { readAt: now },
  });
  return { ok: true as const };
}

export type QuietInput = {
  timezone?: string | null;
  quietFrom?: string | null;
  quietTo?: string | null;
  dailyLimit?: string | null;
};

/**
 * Тихие часы, предел и пояс. Отказ громкий и своими словами: погасшее поле без
 * объяснения человек читает как «ничего не произошло» (правило BG).
 */
export async function updateNotifySettings(input: QuietInput) {
  const userId = await requireUserId();
  if (!userId) return { ok: false as const, reason: "unauth" as const };

  let timezone: string | null = null;
  const rawZone = (input.timezone ?? "").trim();
  if (rawZone) {
    if (!isKnownTimezone(rawZone)) return { ok: false as const, reason: "timezone_invalid" as const };
    timezone = canonicalTimezone(rawZone) ?? rawZone;
  }

  const from = parseClock(input.quietFrom);
  const to = parseClock(input.quietTo);
  if (from === "invalid" || to === "invalid") {
    return { ok: false as const, reason: "clock_invalid" as const };
  }
  // Оба конца или ни одного: один конец окном не является.
  if ((from == null) !== (to == null)) {
    return { ok: false as const, reason: "clock_pair" as const };
  }
  if (from != null && to != null && from === to) {
    return { ok: false as const, reason: "clock_same" as const };
  }
  // Пояса нет — тихих часов нет вовсе (разбор BN): обещать их молча нельзя.
  if (from != null && !timezone) {
    return { ok: false as const, reason: "timezone_required" as const };
  }

  const limit = parseDailyLimit(input.dailyLimit);
  if (limit === "invalid") return { ok: false as const, reason: "limit_invalid" as const };

  await prisma.user.update({
    where: { id: userId },
    data: { timezone, quietFrom: from, quietTo: to, notifyDailyLimit: limit },
  });
  revalidatePath("/", "layout");
  return { ok: true as const };
}

/**
 * Только дневной предел — шаг «Разрешения» мастера карточки (слайс IL). Тихие
 * часы и пояс не трогает: шаг их не показывает, и переписать их молча значило
 * бы стереть чужую настройку. Разбор — тот же `parseDailyLimit`.
 */
export async function setNotifyDailyLimit(raw: string | null) {
  const userId = await requireUserId();
  if (!userId) return { ok: false as const, reason: "unauth" as const };
  const limit = parseDailyLimit(raw);
  if (limit === "invalid") return { ok: false as const, reason: "limit_invalid" as const };
  await prisma.user.update({ where: { id: userId }, data: { notifyDailyLimit: limit } });
  return { ok: true as const };
}
