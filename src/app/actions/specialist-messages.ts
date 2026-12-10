"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";
import {
  PRO_BODY_CHARS,
  postBlockedFor,
  sideOf,
  validateBlockReason,
  validateCustomerPost,
  validateInstructorPost,
  validateSpecialistReply,
  type ProPostReason,
  type ProSide,
} from "@/lib/specialists/messages";
import { specialistDisplayName } from "@/lib/specialists/read";
import { miniState } from "@/lib/mini/rules";
import {
  instructorChatAllowed,
  instructorToStudentAllowed,
  type InstructorChatReason,
  type StudentChatReason,
} from "@/lib/classes/instructor-chat";
import { instructorNamed } from "@/lib/specialists/company-link";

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
  reason:
    | ProPostReason
    | InstructorChatReason
    | StudentChatReason
    | "unauth"
    | "not_found"
    | "reason_required"
    | "not_specialist";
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
 * Общая часть всех дверей заказчика: счёт потолков, нитка, запись и уведомление.
 *
 * Дверей три (включённый профиль DB, живое объявление DN, запись на занятие FK), и они
 * отличаются **только тем, чем открываются**. Третья копия этих сорока строк разошлась
 * бы с первыми двумя — у записи один автор (правило BI, урок BX о двух сборках).
 */
async function postAsCustomer(input: {
  userId: string;
  otherUserId: string;
  body: string;
  /** Чем открыта дверь: для `validateCustomerPost` это и значит «профиль включён». */
  doorOpen: boolean;
  /** Пометка «по занятию» (FK): ставит её сервер, а не браузер. */
  classSlotId?: string | null;
}): Promise<ProMessageResult> {
  const { userId, otherUserId } = input;
  const body = input.body;

  const thread = await prisma.specialistThread.findUnique({
    where: { specialistUserId_customerUserId: { specialistUserId: otherUserId, customerUserId: userId } },
    select: { id: true, blockedAt: true, blockedBySide: true },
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
    // Закрыть нитку вправе любая сторона (слайс FL): нельзя писать в ту, которую
    // закрыл собеседник, а свою блокировку сторона снимает сама.
    blocked: thread ? postBlockedFor("CUSTOMER", thread) : false,
    profileEnabled: input.doorOpen,
    threadExists: thread !== null,
    self: otherUserId === userId,
    todayCount,
    unansweredCount: unanswered,
  });
  if (!check.ok) return { ok: false, reason: check.reason };

  const now = new Date();
  const saved = await prisma.$transaction(async (tx) => {
    const row =
      thread ??
      (await tx.specialistThread.create({
        data: { specialistUserId: otherUserId, customerUserId: userId },
        select: { id: true, blockedAt: true, blockedBySide: true },
      }));
    await tx.specialistMessage.create({
      data: {
        threadId: row.id,
        side: "CUSTOMER",
        authorUserId: userId,
        body: body.trim(),
        classSlotId: input.classSlotId ?? null,
      },
    });
    await tx.specialistThread.update({
      where: { id: row.id },
      // Написавший своё прочёл: иначе значок зажигался бы от своих же слов.
      data: { lastMessageAt: now, customerReadAt: now },
    });
    return row;
  });

  const me = await prisma.user.findUnique({
    where: { id: userId },
    select: { firstName: true, lastName: true, name: true, username: true },
  });
  await notifyOther({
    userId: otherUserId,
    fromName: me ? specialistDisplayName(me) || (me.username ?? "") : "",
    threadId: saved.id,
    body: body.trim(),
    key: "toSpecialist",
  });

  revalidatePath("/", "layout");
  return { ok: true, threadId: saved.id };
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

  return postAsCustomer({
    userId,
    otherUserId: pro.id,
    body,
    doorOpen: pro.specialistProfile?.enabled === true,
  });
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

  return postAsCustomer({
    userId,
    otherUserId: mini.author.id,
    body,
    // Дверь открыло живое объявление — именно это здесь значит «профиль включён».
    doorOpen: true,
  });
}

/**
 * Написать **преподавателю своего занятия** (слайс FK, решение D2). Третья дверь той же
 * нитки: открывают её запись на занятие и названное имя (два согласия DD) — правило
 * целиком в `instructorChatAllowed`, и то же правило решает, рисовать ли кнопку.
 *
 * Занятие берётся **из записи**, а не из параметра: пометка «по занятию» иначе была бы
 * утверждением о занятии, к которому человек не имеет отношения (дословно правило FI).
 */
export async function writeToClassInstructor(
  bookingIdRaw: unknown,
  bodyRaw: unknown,
): Promise<ProMessageResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const bookingId = typeof bookingIdRaw === "string" ? bookingIdRaw.trim() : "";
  const body = typeof bodyRaw === "string" ? bodyRaw.slice(0, PRO_BODY_CHARS + 1) : "";
  if (!bookingId) return { ok: false, reason: "not_found" };

  // Чужая запись читается как несуществующая: знать, кто ещё ходит на занятие,
  // посторонний не должен (правило DH о чужом черновике).
  const booking = await prisma.classBooking.findFirst({
    where: { id: bookingId, userId },
    select: {
      status: true,
      slot: {
        select: {
          id: true,
          startsAt: true,
          status: true,
          companyId: true,
          instructorUserId: true,
          instructor: { select: { id: true, specialistProfile: { select: { enabled: true } } } },
          company: { select: { status: true, suspendedAt: true, deletedAt: true } },
        },
      },
    },
  });
  const instructor = booking?.slot.instructor;
  if (!booking || !instructor) return { ok: false, reason: "not_found" };
  const slot = booking.slot;

  const mark = await prisma.companyMember.findUnique({
    where: { companyId_userId: { companyId: slot.companyId, userId: instructor.id } },
    select: { canActForCompany: true },
  });
  const named = instructorNamed({
    profileEnabled: instructor.specialistProfile?.enabled === true,
    canActForCompany: mark?.canActForCompany === true,
    companyPublic:
      slot.company.status === "APPROVED" && !slot.company.suspendedAt && !slot.company.deletedAt,
  });

  const gate = instructorChatAllowed(booking, slot, { named });
  if (!gate.ok) return { ok: false, reason: gate.reason };

  return postAsCustomer({
    userId,
    otherUserId: instructor.id,
    body,
    // Дверь открыли запись и названное имя — именно это здесь значит «профиль включён».
    doorOpen: true,
    classSlotId: slot.id,
  });
}

/** Ответ в нитке — своей стороной, какой бы она ни была. */
export async function replyInProThread(threadId: unknown, bodyRaw: unknown): Promise<ProMessageResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const id = typeof threadId === "string" ? threadId : "";
  const body = typeof bodyRaw === "string" ? bodyRaw.slice(0, PRO_BODY_CHARS + 1) : "";

  const thread = await prisma.specialistThread.findUnique({
    where: { id },
    select: {
      id: true,
      specialistUserId: true,
      customerUserId: true,
      blockedAt: true,
      blockedBySide: true,
    },
  });
  if (!thread) return { ok: false, reason: "not_found" };
  const side = sideOf(thread, userId);
  if (!side) return { ok: false, reason: "not_found" };
  // Нитку, закрытую собеседником, не продолжает ни одна сторона (слайс FL): свою
  // блокировку сторона снимает сама, а объяснить её словами вправе тот, кто закрыл.
  if (postBlockedFor(side, thread)) return { ok: false, reason: "blocked" };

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
      blocked: false,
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
 * Закрыть разговор. С четвёртой дверью (слайс FL) его начинает и специалист, поэтому
 * закрыть вправе **любая сторона**: дверь, которую адресат не может закрыть, — не дверь,
 * а право. Причина внутренняя: собеседник видит только «разговор закрыт» (решение BQ).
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
  const side = sideOf(thread, userId);
  if (!side) return { ok: false, reason: "not_found" };
  const check = validateBlockReason(reason);
  if (!check.ok) return { ok: false, reason: "reason_required" };
  await prisma.specialistThread.update({
    where: { id: thread.id },
    data: { blockedAt: new Date(), blockedBySide: side, blockReason: reason },
  });
  revalidatePath("/", "layout");
  return { ok: true, threadId: thread.id };
}

/** Снять свою блокировку. Чужую не снимаем: закрыл собеседник — ему и открывать. */
export async function unblockProThread(threadId: unknown): Promise<ProMessageResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const id = typeof threadId === "string" ? threadId : "";
  const thread = await prisma.specialistThread.findUnique({
    where: { id },
    select: {
      id: true,
      specialistUserId: true,
      customerUserId: true,
      blockedAt: true,
      blockedBySide: true,
    },
  });
  if (!thread) return { ok: false, reason: "not_found" };
  const side = sideOf(thread, userId);
  if (!side) return { ok: false, reason: "not_found" };
  if (thread.blockedAt && postBlockedFor(side, thread)) return { ok: false, reason: "not_specialist" };
  await prisma.specialistThread.update({
    where: { id: thread.id },
    data: { blockedAt: null, blockedBySide: null, blockReason: null },
  });
  revalidatePath("/", "layout");
  return { ok: true, threadId: thread.id };
}

/**
 * **Преподаватель пишет своему ученику** (слайс FL, решение B2) — четвёртая дверь той же
 * нитки и первая, которой разговор начинает сторона `SPECIALIST`.
 *
 * Инициировать вправе только назначенный инструктор занятия (`instructorToStudentAllowed`),
 * и идёт он под **теми же потолками**, что человек с другой стороны: у ответа специалиста
 * потолков нет вовсе, и без этого дверь годилась бы, чтобы завалить ученика сообщениями.
 */
export async function writeToClassStudent(
  bookingIdRaw: unknown,
  bodyRaw: unknown,
): Promise<ProMessageResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const bookingId = typeof bookingIdRaw === "string" ? bookingIdRaw.trim() : "";
  const body = typeof bodyRaw === "string" ? bodyRaw.slice(0, PRO_BODY_CHARS + 1) : "";
  if (!bookingId) return { ok: false, reason: "not_found" };

  const booking = await prisma.classBooking.findUnique({
    where: { id: bookingId },
    select: {
      status: true,
      userId: true,
      slot: { select: { id: true, startsAt: true, status: true, instructorUserId: true } },
    },
  });
  if (!booking) return { ok: false, reason: "not_found" };
  const gate = instructorToStudentAllowed(booking, booking.slot, { userId });
  if (!gate.ok) return { ok: false, reason: gate.reason };

  const studentId = booking.userId;
  const thread = await prisma.specialistThread.findUnique({
    where: { specialistUserId_customerUserId: { specialistUserId: userId, customerUserId: studentId } },
    select: { id: true, blockedAt: true, blockedBySide: true },
  });

  const [todayCount, lastMessages] = await Promise.all([
    prisma.specialistMessage.count({
      where: { authorUserId: userId, side: "SPECIALIST", createdAt: { gte: startOfToday() } },
    }),
    thread
      ? prisma.specialistMessage.findMany({
          where: { threadId: thread.id },
          orderBy: { createdAt: "desc" },
          take: 20,
          select: { side: true },
        })
      : Promise.resolve([] as { side: ProSide }[]),
  ]);
  let unanswered = 0;
  for (const m of lastMessages) {
    if (m.side !== "SPECIALIST") break;
    unanswered += 1;
  }

  const check = validateInstructorPost(body, {
    blocked: thread ? postBlockedFor("SPECIALIST", thread) : false,
    self: studentId === userId,
    todayCount,
    unansweredCount: unanswered,
  });
  if (!check.ok) return { ok: false, reason: check.reason };

  const now = new Date();
  const saved = await prisma.$transaction(async (tx) => {
    const row =
      thread ??
      (await tx.specialistThread.create({
        data: { specialistUserId: userId, customerUserId: studentId },
        select: { id: true, blockedAt: true, blockedBySide: true },
      }));
    await tx.specialistMessage.create({
      data: {
        threadId: row.id,
        side: "SPECIALIST",
        authorUserId: userId,
        body: body.trim(),
        // Пометка «по занятию» — из самой записи, а не из параметра (правило FI).
        classSlotId: booking.slot.id,
      },
    });
    await tx.specialistThread.update({
      where: { id: row.id },
      data: { lastMessageAt: now, specialistReadAt: now },
    });
    return row;
  });

  const me = await prisma.user.findUnique({
    where: { id: userId },
    select: { firstName: true, lastName: true, name: true, username: true },
  });
  await notifyOther({
    userId: studentId,
    fromName: me ? specialistDisplayName(me) || (me.username ?? "") : "",
    threadId: saved.id,
    body: body.trim(),
    key: "toCustomer",
  });

  revalidatePath("/", "layout");
  return { ok: true, threadId: saved.id };
}
