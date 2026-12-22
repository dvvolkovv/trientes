"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireOwner } from "@/lib/authz/guard";
import { logAdminAction } from "@/lib/admin/audit";
import { ladderStartsAtZero, parseLevel, parseLevelKey, parseProgram } from "@/lib/loyalty/admin-rules";
import { readLoyaltyLevels, PROGRAM_ID } from "@/lib/loyalty/program";

/**
 * Программой лояльности управляет **владелец платформы** (`requireOwner`): правка
 * меняет лестницу у всей сети разом — управление системой, а не работа по заявке
 * (разборы AS, DX, EP). Своей очереди и своего уровня прав у раздела нет.
 *
 * Деньгами эти действия не распоряжаются: начисления нет вовсе (BD, CK), и на экране
 * это сказано словами. Здесь правится **объявление**.
 */

export async function saveLoyaltyProgram(raw: { currency: string; days: string }) {
  const admin = await requireOwner();
  if (!admin.ok) return { ok: false as const, reason: "forbidden" };
  const parsed = parseProgram(raw);
  if (!parsed.ok) return { ok: false as const, reason: parsed.reason };

  await prisma.loyaltyProgram.upsert({
    where: { id: PROGRAM_ID },
    create: { id: PROGRAM_ID, ...parsed.value, updatedById: admin.userId },
    update: { ...parsed.value, updatedById: admin.userId },
  });
  await logAdminAction({
    actorId: admin.userId,
    action: "SET_LOYALTY_PROGRAM",
    targetType: "LoyaltyProgram",
    targetId: PROGRAM_ID,
    details: { currency: parsed.value.currency, turnoverDays: parsed.value.turnoverDays },
  });
  revalidatePath("/", "layout");
  return { ok: true as const };
}

export async function saveLoyaltyLevel(raw: { key: string; title: string; min: string; bonus: string }) {
  const admin = await requireOwner();
  if (!admin.ok) return { ok: false as const, reason: "forbidden" };

  // Остальные ступени читаются из базы: порог должен быть единственным, а пустая
  // таблица означает, что лестница пока живёт в коде — первая же правка её забирает.
  const current = await prisma.loyaltyLevel.findMany({
    select: { key: true, minTurnover: true, bonusPercent: true },
  });
  const others = current.map((r) => ({
    key: r.key,
    minTurnover: Number(r.minTurnover),
    bonusPercent: Number(r.bonusPercent),
  }));
  const parsed = parseLevel(raw, others);
  if (!parsed.ok) return { ok: false as const, reason: parsed.reason };
  const v = parsed.value;

  const after = [...others.filter((o) => o.key !== v.key), { key: v.key, minTurnover: v.minTurnover, bonusPercent: v.bonusPercent }];
  if (!ladderStartsAtZero(after)) return { ok: false as const, reason: "base_required" };

  const row = await prisma.loyaltyLevel.upsert({
    where: { key: v.key },
    create: { key: v.key, title: v.title, minTurnover: v.minTurnover, bonusPercent: v.bonusPercent },
    update: { title: v.title, minTurnover: v.minTurnover, bonusPercent: v.bonusPercent },
    select: { id: true },
  });
  await logAdminAction({
    actorId: admin.userId,
    action: "SET_LOYALTY_LEVEL",
    targetType: "LoyaltyLevel",
    targetId: row.id,
    details: { key: v.key, minTurnover: v.minTurnover, bonusPercent: v.bonusPercent, removed: false },
  });
  revalidatePath("/", "layout");
  return { ok: true as const };
}

export async function removeLoyaltyLevel(rawKey: string) {
  const admin = await requireOwner();
  if (!admin.ok) return { ok: false as const, reason: "forbidden" };
  const key = parseLevelKey(rawKey);
  if (!key) return { ok: false as const, reason: "key_invalid" };

  const tiers = await readLoyaltyLevels();
  const rest = tiers.filter((t) => t.key !== key);
  if (rest.length === tiers.length) return { ok: false as const, reason: "not_found" };
  // Пустая лестница означала бы, что уровня нет ни у кого; а снос нулевой ступени —
  // что у человека без покупок уровня нет вовсе (правило BD).
  if (rest.length === 0) return { ok: false as const, reason: "last_level" };
  if (!ladderStartsAtZero(rest)) return { ok: false as const, reason: "base_required" };

  const row = await prisma.loyaltyLevel.findUnique({ where: { key }, select: { id: true } });
  if (!row) return { ok: false as const, reason: "not_found" };
  await prisma.loyaltyLevel.delete({ where: { key } });
  await logAdminAction({
    actorId: admin.userId,
    action: "SET_LOYALTY_LEVEL",
    targetType: "LoyaltyLevel",
    targetId: row.id,
    details: { key, removed: true },
  });
  revalidatePath("/", "layout");
  return { ok: true as const };
}
