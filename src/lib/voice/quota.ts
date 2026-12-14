/**
 * Суточный счёт голосового ввода (слайс GJ).
 *
 * Обе двери платные, поэтому счёт на человека и до работы (приём BC). Нет Redis —
 * потолка нет, но **дверь не запираем** (правило AR, дословно как у вложений FP):
 * разговор человека дороже нашего кэша.
 */

import { redis } from "@/lib/redis";

export type VoiceQuotaKind = "transcribe" | "polish";

export async function voiceQuotaSpent(kind: VoiceQuotaKind, userId: string, limit: number): Promise<boolean> {
  try {
    const day = new Date().toISOString().slice(0, 10);
    const key = `voice:${kind}:${userId}:${day}`;
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, 60 * 60 * 24);
    return count > limit;
  } catch {
    return false;
  }
}
