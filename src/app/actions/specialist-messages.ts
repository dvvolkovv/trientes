"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";
import {
  PRO_BODY_CHARS,
  sideOf,
  validateBlockReason,
  validateCustomerPost,
  validateSpecialistReply,
  type ProPostReason,
} from "@/lib/specialists/messages";
import { specialistDisplayName } from "@/lib/specialists/read";
import { miniState } from "@/lib/mini/rules";

const SITE_ORIGIN = process.env.SITE_ORIGIN ?? "https://trientes.org";
/** Сколько знаков сообщения уходит в уведомление: остальное человек прочтёт в нитке. */
const EXCERPT = 300;

async function requireUserId(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

function startOfToday(): Date {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

type Fail = {
  ok: false;
  reason: ProPostReason | "unauth" | "not_found" | "reason_required" | "not_specialist";
};

export type ProMessageResult = { ok: true; threadId: string } | Fail;

async function notifyOther(input: {
  userId: string;
  fromName: string;
  threadId: string;
  body: string;
  key: "toSpecialist" | "toCustomer";
}): Promise<void> {
  try {
    const user = await prisma.user.findUnique({
      where: { id: input.userId },
      select: { id: true, preferredLocale: true },
    });
    if (!user) return;
    const locale = pickLocale(user.preferredLocale);
    const url = `${SITE_ORIGIN}/${locale}/cabinet/pro-chats/${input.threadId}`;
    const vars = { who: input.fromName };
    const subject = await rawMessage(locale, `notify.specialistMessage.${input.key}.subject`, vars);
    const body = await rawMessage(locale, `notify.specialistMessage.${input.key}.body`, vars);
    const excerpt = input.body.length > EXCERPT ? `${input.body.slice(0, EXCERPT)}…` : input.body;
    await notifyUser({ userId: user.id, subject, text: [body, excerpt, url].join("\n\n"), url });
  } catch (error) {
    // Сбой уведомления разговор не роняет (прецеденты `ensureCase` AN и BE):
    // сообщение в нитке дороже письма о нём.
    console.error("specialist_message_notify_failed", input.threadId, error);
  }
}

/**
 * Написать специалисту. Нитка одна на пару (`@@unique`): второе обращение — та же
 * нитка, иначе ответ уходит в одну, а человек смотрит в другую (решение BQ).
 */
export async function writeToSpecialist(
  specialistUsername: unknown,
  bodyRaw: unknown,
): Promise<ProMessageResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const username = typeof specialistUsername === "string" ? specialistUsername.trim().toLowerCase() : "";
  const body = typeof bodyRaw === "string" ? bodyRaw.slice(0, PRO_BODY_CHARS + 1) : "";
  if (!username) return { ok: false, reason: "not_found" };

  const pro = await prisma.user.findFirst({
    where: { username },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      name: true,
      username: true,
      specialistProfile: { select: { enabled: true } },
    },
  });
  if (!pro) return { ok: false, reason: "not_found" };

  const thread = await prisma.specialistThread.findUnique({
    where: { specialistUserId_customerUserId: { specialistUserId: pro.id, customerUserId: userId } },
    select: { id: true, blockedAt: true },
  });

  const [todayCount, lastMessages] = await Promise.all([
    prisma.specialistMessage.count({
      where: { authorUserId: userId, side: "CUSTOMER", createdAt: { gte: startOfToday() } },
    }),
    thread
      ? prisma.specialistMessage.findMany({
          where: { threadId: thread.id },
          orderBy: { createdAt: "desc" },
          take: 20,
          select: { side: true },
        })
      : Promise.resolve([] as { side: "SPECIALIST" | "CUSTOMER" }[]),
  ]);

  let unanswered = 0;
  for (const m of lastMessages) {
    if (m.side !== "CUSTOMER") break;
    unanswered += 1;
  }

  const check = validateCustomerPost(body, {
    blocked: thread?.blockedAt != null,
    profileEnabled: pro.specialistProfile?.enabled === true,
    threadExists: thread !== null,
    self: pro.id === userId,
    todayCount,
    unansweredCount: unanswered,
  });
  if (!check.ok) return { ok: false, reason: check.reason };

  const now = new Date();
  const saved = await prisma.$transaction(async (tx) => {
    const row =
      thread ??
      (await tx.specialistThread.create({
        data: { specialistUserId: pro.id, customerUserId: userId },
        select: { id: true, blockedAt: true },
      }));
    await tx.specialistMessage.create({
      data: { threadId: row.id, side: "CUSTOMER", authorUserId: userId, body: body.trim() },
    });
    await tx.specialistThread.update({
      where: { id: row.id },
      data: { lastMessageAt: now, customerReadAt: now },
    });
    return row;
  });

  const me = await prisma.user.findUnique({
    where: { id: userId },
    select: { firstName: true, lastName: true, name: true, username: true },
  });
  await notifyOther({
    userId: pro.id,
    fromName: me ? specialistDisplayName(me) || (me.username ?? "") : "",
    threadId: saved.id,
    body: body.trim(),
    key: "toSpecialist",
  });

  revalidatePath("/", "layout");
  return { ok: true, threadId: saved.id };
}

/**
 * Написать продавцу мини-паспорта (слайс DN). Своего мессенджера не заводим: нитка
 * «человек ↔ человек» уже есть, одна на пару, со своим непрочитанным и блокировкой.
 *
 * От `writeToSpecialist` эта дверь отличается **только тем, чем она открывается**: там
 * это включённый профиль специалиста, здесь — живое объявление. Пределы, блокировка и
 * уведомления те же, и считаются тем же `validateCustomerPost`: разговор один и тот же
 * по природе, и расхождение потолков читалось бы как случайность.
 */
export async function writeToMiniSeller(
  miniIdRaw: unknown,
  bodyRaw: unknown,
): Promise<ProMessageResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const miniId = typeof miniIdRaw === "string" ? miniIdRaw.trim() : "";
  const body = typeof bodyRaw === "string" ? bodyRaw.slice(0, PRO_BODY_CHARS + 1) : "";
  if (!miniId) return { ok: false, reason: "not_found" };

  const mini = await prisma.miniPassport.findUnique({
    where: { id: miniId },
    select: {
      id: true,
      publishedAt: true,
      expiresAt: true,
      soldOutAt: true,
      suspendedAt: true,
      movedToProductId: true,
      author: {
        select: { id: true, firstName: true, lastName: true, name: true, username: true },
      },
    },
  });
  // Снятое, проданное и истёкшее объявление новый разговор не открывает: публичного у
  // него больше нет ничего (то же, что выключенный профиль в `writeToSpecialist`).
  if (!mini || miniState(mini) !== "LIVE") return { ok: false, reason: "not_found" };

  const seller = mini.author;
  const thread = await prisma.specialistThread.findUnique({
    where: { specialistUserId_customerUserId: { specialistUserId: seller.id, customerUserId: userId } },
    select: { id: true, blockedAt: true },
  });

  const [todayCount, lastMessages] = await Promise.all([
    prisma.specialistMessage.count({
      where: { authorUserId: userId, side: "CUSTOMER", createdAt: { gte: startOfToday() } },
    }),
    thread
      ? prisma.specialistMessage.findMany({
          where: { threadId: thread.id },
          orderBy: { createdAt: "desc" },
          take: 20,
          select: { side: true },
        })
      : Promise.resolve([] as { side: "SPECIALIST" | "CUSTOMER" }[]),
  ]);

  let unanswered = 0;
  for (const m of lastMessages) {
    if (m.side !== "CUSTOMER") break;
    unanswered += 1;
  }

  const check = validateCustomerPost(body, {
    blocked: thread?.blockedAt != null,
    // Дверь открыло живое объявление — именно это здесь значит «профиль включён».
    profileEnabled: true,
    threadExists: thread !== null,
    self: seller.id === userId,
    todayCount,
    unansweredCount: unanswered,
  });
  if (!check.ok) return { ok: false, reason: check.reason };

  const now = new Date();
  const saved = await prisma.$transaction(async (tx) => {
    const row =
      thread ??
      (await tx.specialistThread.create({
        data: { specialistUserId: seller.id, customerUserId: userId },
        select: { id: true, blockedAt: true },
      }));
    await tx.specialistMessage.create({
      data: { threadId: row.id, side: "CUSTOMER", authorUserId: userId, body: body.trim() },
    });
    await tx.specialistThread.update({
      where: { id: row.id },
      data: { lastMessageAt: now, customerReadAt: now },
    });
    return row;
  });

  const me = await prisma.user.findUnique({
    where: { id: userId },
    select: { firstName: true, lastName: true, name: true, username: true },
  });
  await notifyOther({
    userId: seller.id,
    fromName: me ? specialistDisplayName(me) || (me.username ?? "") : "",
    threadId: saved.id,
    body: body.trim(),
    key: "toSpecialist",
  });

  revalidatePath("/", "layout");
  return { ok: true, threadId: saved.id };
}

/** Ответ в нитке — своей стороной, какой бы она ни была. */
export async function replyInProThread(threadId: unknown, bodyRaw: unknown): Promise<ProMessageResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const id = typeof threadId === "string" ? threadId : "";
  const body = typeof bodyRaw === "string" ? bodyRaw.slice(0, PRO_BODY_CHARS + 1) : "";

  const thread = await prisma.specialistThread.findUnique({
    where: { id },
    select: { id: true, specialistUserId: true, customerUserId: true, blockedAt: true },
  });
  if (!thread) return { ok: false, reason: "not_found" };
  const side = sideOf(thread, userId);
  if (!side) return { ok: false, reason: "not_found" };

  if (side === "CUSTOMER") {
    // Заказчик в своей же нитке идёт теми же потолками, что при первом сообщении:
    // иначе поток в тишину обходил бы ограничитель через готовую нитку.
    const [todayCount, lastMessages] = await Promise.all([
      prisma.specialistMessage.count({
        where: { authorUserId: userId, side: "CUSTOMER", createdAt: { gte: startOfToday() } },
      }),
      prisma.specialistMessage.findMany({
        where: { threadId: thread.id },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: { side: true },
      }),
    ]);
    let unanswered = 0;
    for (const m of lastMessages) {
      if (m.side !== "CUSTOMER") break;
      unanswered += 1;
    }
    const check = validateCustomerPost(body, {
      blocked: thread.blockedAt != null,
      profileEnabled: true,
      threadExists: true,
      self: false,
      todayCount,
      unansweredCount: unanswered,
    });
    if (!check.ok) return { ok: false, reason: check.reason };
  } else {
    const check = validateSpecialistReply(body);
    if (!check.ok) return { ok: false, reason: check.reason };
  }

  const now = new Date();
  await prisma.$transaction([
    prisma.specialistMessage.create({
      data: { threadId: thread.id, side, authorUserId: userId, body: body.trim() },
    }),
    prisma.specialistThread.update({
      where: { id: thread.id },
      data:
        side === "SPECIALIST"
          ? { lastMessageAt: now, specialistReadAt: now }
          : { lastMessageAt: now, customerReadAt: now },
    }),
  ]);

  const me = await prisma.user.findUnique({
    where: { id: userId },
    select: { firstName: true, lastName: true, name: true, username: true },
  });
  await notifyOther({
    userId: side === "SPECIALIST" ? thread.customerUserId : thread.specialistUserId,
    fromName: me ? specialistDisplayName(me) || (me.username ?? "") : "",
    threadId: thread.id,
    body: body.trim(),
    key: side === "SPECIALIST" ? "toCustomer" : "toSpecialist",
  });

  revalidatePath("/", "layout");
  return { ok: true, threadId: thread.id };
}

/** Пометить нитку прочитанной — своей стороной (непрочитанное считается на человека). */
export async function markProThreadRead(threadId: unknown): Promise<{ ok: boolean }> {
  const userId = await requireUserId();
  if (!userId) return { ok: false };
  const id = typeof threadId === "string" ? threadId : "";
  const thread = await prisma.specialistThread.findUnique({
    where: { id },
    select: { id: true, specialistUserId: true, customerUserId: true },
  });
  if (!thread) return { ok: false };
  const side = sideOf(thread, userId);
  if (!side) return { ok: false };
  await prisma.specialistThread.update({
    where: { id: thread.id },
    data: side === "SPECIALIST" ? { specialistReadAt: new Date() } : { customerReadAt: new Date() },
  });
  return { ok: true };
}

/**
 * Блокировка — право специалиста: это его дверь. Причина внутренняя, заказчик видит
 * только «специалист закрыл этот разговор» (дословно решение BQ).
 */
export async function blockProThread(threadId: unknown, reasonRaw: unknown): Promise<ProMessageResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const id = typeof threadId === "string" ? threadId : "";
  const reason = typeof reasonRaw === "string" ? reasonRaw.trim().slice(0, 300) : "";
  const thread = await prisma.specialistThread.findUnique({
    where: { id },
    select: { id: true, specialistUserId: true, customerUserId: true },
  });
  if (!thread) return { ok: false, reason: "not_found" };
  if (sideOf(thread, userId) !== "SPECIALIST") return { ok: false, reason: "not_specialist" };
  const check = validateBlockReason(reason);
  if (!check.ok) return { ok: false, reason: "reason_required" };
  await prisma.specialistThread.update({
    where: { id: thread.id },
    data: { blockedAt: new Date(), blockReason: reason },
  });
  revalidatePath("/", "layout");
  return { ok: true, threadId: thread.id };
}

export async function unblockProThread(threadId: unknown): Promise<ProMessageResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const id = typeof threadId === "string" ? threadId : "";
  const thread = await prisma.specialistThread.findUnique({
    where: { id },
    select: { id: true, specialistUserId: true, customerUserId: true },
  });
  if (!thread) return { ok: false, reason: "not_found" };
  if (sideOf(thread, userId) !== "SPECIALIST") return { ok: false, reason: "not_specialist" };
  await prisma.specialistThread.update({
    where: { id: thread.id },
    data: { blockedAt: null, blockReason: null },
  });
  revalidatePath("/", "layout");
  return { ok: true, threadId: thread.id };
}
