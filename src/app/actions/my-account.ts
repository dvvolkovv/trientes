"use server";

import { cookies } from "next/headers";
import { rm, unlink } from "node:fs/promises";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { loadMfaGate } from "@/lib/authz/guard";
import { authSessionCookieName } from "@/lib/session";
import { currentFreshLoginAt } from "@/lib/session-fresh";
import { loginFresh } from "@/lib/pay-link/rules";
import { handoffSeat } from "@/lib/classes/handoff";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import {
  collectFilesToErase,
  deletionBlockers,
  readDeletionFacts,
  type DeletionBlocker,
} from "@/lib/account/deletion";

type Fail = { ok: false; reason: string; blockers?: DeletionBlocker[] };
type Result = { ok: true } | Fail;

/**
 * Кто перед нами, показал ли второй фактор и свеж ли вход.
 *
 * Удаление необратимо, поэтому свежий вход обязателен (правило CP о смене получателя
 * денег): украденного пароля не должно хватать, чтобы стереть человека. Проверка стоит в
 * самом действии, а не только на странице: серверное действие вызывается прямым запросом
 * (дыра, которую живой прогон BA нашёл у `startMfaEnrollment`).
 */
async function requireFreshSelf(): Promise<{ ok: true; userId: string } | Fail> {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return { ok: false, reason: "unauth" };
  if ((await loadMfaGate()) === "verify") return { ok: false, reason: "verify_first" };
  if (!loginFresh(await currentFreshLoginAt(), new Date())) {
    return { ok: false, reason: "stale_login" };
  }
  return { ok: true, userId };
}

/**
 * Удалить свою учётную запись.
 *
 * Личное уходит каскадом, авторство в чужих журналах отвязывается — это задаёт схема.
 * Здесь три дела, которых каскад сделать не может: препятствия, освобождение занятых
 * мест (у слота хранимый счётчик — DI/EA, и голый каскад оставил бы место мёртвым) и
 * файлы.
 */
export async function deleteMyAccount(confirm: boolean): Promise<Result> {
  const me = await requireFreshSelf();
  if (!me.ok) return me;
  if (!confirm) return { ok: false, reason: "not_confirmed" };
  const userId = me.userId;

  const blockers = deletionBlockers(await readDeletionFacts(userId));
  if (blockers.length > 0) return { ok: false, reason: "blocked", blockers };

  const [user, files] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, username: true, preferredLocale: true },
    }),
    collectFilesToErase(userId),
  ]);

  // Весть уходит **до** удаления, пока адрес ещё на месте (приём CP о вести на старый
  // канал): человек должен узнать, если его запись удалил не он.
  if (user) {
    const locale = user.preferredLocale || "en";
    await notifyUser({ source: "account",
      // Запись уходит каскадом вместе с человеком — в ленту её не кладём.
      skipFeed: true,
      userId,
      subject: await rawMessage(locale, "notify.accountDeleted.subject"),
      text: await rawMessage(locale, "notify.accountDeleted.text"),
    }).catch((err) => console.error("[account] farewell notice failed:", err));
  }

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    // Живые записи на будущие занятия: место идёт первому в очереди, а передать некому —
    // возвращается в слот. Тем же `handoffSeat`, что отмена записи: у числа один автор.
    const bookings = await tx.classBooking.findMany({
      where: { userId, status: "BOOKED", slot: { status: "SCHEDULED", startsAt: { gt: now } } },
      select: { id: true, slot: { select: { id: true, status: true, startsAt: true, bookedSeats: true } } },
    });
    for (const b of bookings) {
      const seat = await handoffSeat(tx, b.slot, now);
      if (seat.kind === "released") {
        await tx.classSlot.update({
          where: { id: b.slot.id },
          data: { bookedSeats: { decrement: b.slot.bookedSeats > 0 ? 1 : 0 } },
        });
      }
    }
    // Удержанное за ним место (очередь EA) тоже надо передать: `bookedSeats` его считает.
    const held = await tx.classWaitlist.findMany({
      where: { userId, status: "OFFERED" },
      select: { slot: { select: { id: true, status: true, startsAt: true, bookedSeats: true } } },
    });
    for (const h of held) {
      const seat = await handoffSeat(tx, h.slot, now);
      if (seat.kind === "released") {
        await tx.classSlot.update({
          where: { id: h.slot.id },
          data: { bookedSeats: { decrement: h.slot.bookedSeats > 0 ? 1 : 0 } },
        });
      }
    }
    await tx.user.delete({ where: { id: userId } });
  });

  // Файлы — после удаления строк: сорвавшееся удаление не должно оставить запись без
  // её же кадров. Чужого адреса в списке быть не может (собран правилом под нашими корнями).
  for (const dir of files.dirs) await rm(dir, { recursive: true, force: true }).catch(() => {});
  for (const file of files.files) await unlink(file).catch(() => {});

  // Сеансы ушли каскадом, но cookie браузера надо погасить руками — иначе человек
  // остался бы с ключом к записи, которой нет.
  (await cookies()).delete(authSessionCookieName());
  return { ok: true };
}
