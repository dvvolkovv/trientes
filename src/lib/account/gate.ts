import { auth } from "@/auth";
import { loadMfaGate } from "@/lib/authz/guard";

/**
 * Кто перед нами — и показал ли он второй фактор, если тот заведён.
 *
 * Жила в `src/app/actions/account.ts` (слайс BT) и переехала сюда, когда дверей
 * к своей учётной записи стало больше одной: в файле с `"use server"` экспорт
 * сделал бы калитку серверным действием, доступным снаружи, а копия правила во
 * второй двери разошлась бы с первой (правило BI).
 *
 * Проверка не только на странице: страница кабинета отправляет на ввод кода
 * сама, но серверное действие вызывается прямым запросом, и без этой строки
 * украденного пароля хватало бы, чтобы править профиль мимо фактора — ровно та
 * дыра, которую живой прогон слайса BA нашёл у `startMfaEnrollment`.
 */
export async function requireOwnAccount(): Promise<
  { ok: true; userId: string } | { ok: false; reason: string }
> {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return { ok: false, reason: "unauth" };
  if ((await loadMfaGate()) === "verify") return { ok: false, reason: "verify_first" };
  return { ok: true, userId };
}
