/**
 * Ядро ответа в нитке «человек ↔ специалист» — одно на две двери (слайс FP).
 *
 * Дверей две: серверное действие из страницы разговора (текст, точка на карте) и
 * маршрут `POST /api/pro-chat/send`, который несёт файлы. У записи один автор
 * (правило BI, урок BX о двух сборках), поэтому проверки, транзакция и уведомление
 * живут здесь, а двери — только транспорт.
 *
 * **Вложения браузер не объявляет.** Третьего параметра у действия нет нарочно:
 * серверное действие вызывается прямым запросом (дыра, найденная в своём же коде в
 * BA), и список файлов, пришедший из браузера, означал бы «припиши к сообщению вот
 * эти имена». Имена придумывает маршрут, записавший файлы.
 */

import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";
import {
  postBlockedFor,
  sideOf,
  validateCustomerPost,
  validateSpecialistReply,
  type ProPostReason,
} from "@/lib/specialists/messages";
import { specialistDisplayName } from "@/lib/specialists/read";
import { bodyRequired, type ProAttachment, type ProGeo } from "@/lib/specialists/chat-media";
import type { Prisma } from "@prisma/client";

const SITE_ORIGIN = process.env.SITE_ORIGIN ?? "https://trientes.org";
/** Сколько знаков сообщения уходит в уведомление: остальное человек прочтёт в нитке. */
const EXCERPT = 300;

export type ProReplyFail = {
  ok: false;
  reason: ProPostReason | "unauth" | "not_found" | "body_too_long";
};
export type ProReplyResult = { ok: true; threadId: string; messageId: string } | ProReplyFail;

function startOfToday(): Date {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

export async function notifyProOther(input: {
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
    await notifyUser({ source: "messages", userId: user.id, subject, text: [body, excerpt, url].join("\n\n"), url });
  } catch (error) {
    // Сбой уведомления разговор не роняет (прецеденты `ensureCase` AN и BE):
    // сообщение в нитке дороже письма о нём.
    console.error("specialist_message_notify_failed", input.threadId, error);
  }
}

/**
 * Ответ в своей нитке — своей стороной, какой бы она ни была.
 *
 * Порядок проверок — порядок их силы (тот же, которым BG проверяет отключения перед
 * квотой): в нитку, закрытую **собеседником**, не уходит ни слово, ни файл, ни точка;
 * заказчик идёт теми же потолками, что при первом сообщении, иначе поток в тишину
 * обходил бы ограничитель через готовую нитку.
 */
export async function postProReply(input: {
  userId: string;
  threadId: string;
  body: string;
  attachments?: ProAttachment[];
  geo?: ProGeo | null;
}): Promise<ProReplyResult> {
  const { userId } = input;
  const body = input.body;
  const attachments = input.attachments ?? [];
  const geo = input.geo ?? null;
  const withMedia = !bodyRequired({ attachments: attachments.length, geo: geo !== null });

  const thread = await prisma.specialistThread.findUnique({
    where: { id: input.threadId },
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
  if (postBlockedFor(side, thread)) return { ok: false, reason: "blocked" };

  if (side === "CUSTOMER") {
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
      withMedia,
    });
    if (!check.ok) return { ok: false, reason: check.reason };
  } else {
    const check = validateSpecialistReply(body, { withMedia });
    if (!check.ok) return { ok: false, reason: check.reason };
  }

  const now = new Date();
  const saved = await prisma.$transaction(async (tx) => {
    const message = await tx.specialistMessage.create({
      data: {
        threadId: thread.id,
        side,
        authorUserId: userId,
        body: body.trim(),
        attachments: attachments.length > 0 ? (attachments as unknown as Prisma.InputJsonValue) : undefined,
        geoLat: geo?.lat ?? null,
        geoLon: geo?.lon ?? null,
        geoLabel: geo?.label ?? null,
      },
      select: { id: true },
    });
    await tx.specialistThread.update({
      where: { id: thread.id },
      // Написавший своё прочёл: иначе значок зажигался бы от своих же слов.
      data:
        side === "SPECIALIST"
          ? { lastMessageAt: now, specialistReadAt: now }
          : { lastMessageAt: now, customerReadAt: now },
    });
    return message;
  });

  const me = await prisma.user.findUnique({
    where: { id: userId },
    select: { firstName: true, lastName: true, name: true, username: true },
  });
  await notifyProOther({
    userId: side === "SPECIALIST" ? thread.customerUserId : thread.specialistUserId,
    fromName: me ? specialistDisplayName(me) || (me.username ?? "") : "",
    threadId: thread.id,
    // В письме у вложения нет слов: его подпись живёт в переводах страницы, а
    // уведомление собирается вне запроса (`rawMessage`) — пусть лучше придёт
    // короткая весть, чем вписанная по-английски строка (болезнь AU).
    body: body.trim(),
    key: side === "SPECIALIST" ? "toCustomer" : "toSpecialist",
  });

  return { ok: true, threadId: thread.id, messageId: saved.id };
}
