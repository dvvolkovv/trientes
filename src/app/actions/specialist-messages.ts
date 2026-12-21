"use server";

import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import {
  PRO_BODY_CHARS,
  postBlockedFor,
  sideOf,
  validateBlockReason,
  validateCustomerPost,
  validateInstructorPost,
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
import { notifyProOther, postProReply } from "@/lib/specialists/post-reply";
import { parseProGeo } from "@/lib/specialists/chat-media";
import { readProThreadSince } from "@/lib/specialists/threads";
import { proViewRows, type ProViewRow } from "@/lib/specialists/view-rows";
import { getViewerCompanyById, canEditSection } from "@/lib/business";
import { pointScopeAllows } from "@/lib/company-team/permissions";
import { logCompanyAction } from "@/lib/company-team/journal";
import { slotManagedBy } from "@/lib/classes/rules";
import {
  groupSendAllowed,
  validateBulkSelection,
  type BulkReason,
  type GroupSendReason,
} from "@/lib/classes/roster-actions";

/**
 * Страницу из этих действий никто не обновляет (починка GB, 13.12.2026).
 *
 * Прежде каждое из них звало `revalidatePath("/", "layout")`, а он сбрасывает **весь**
 * кэш роутера: Next заново префетчит каждую ссылку шапки, меню и подвала. Живой замер
 * на одной и той же нитке дал **13 запросов к страницам на одно нажатие** против
 * **нуля** у того же пути без него (отправка текста идёт маршрутом с файлами).
 * Инвалидировать ему в этом проекте нечего вовсе: пререндера нет ни у одной страницы
 * (`prerender-manifest` знает только `robots.txt`, `sitemap.xml` и значки), `use cache`
 * не стоит нигде, а клиентский кэш динамических страниц выключен по умолчанию — то
 * есть он работал как «router.refresh() с сервера».
 *
 * Чем обновляется экран вместо него: новые реплики приносит своя выборка
 * (`pollProThread`), начало разговора — переход на страницу нитки (`router.push`),
 * а редкое нажатие блокировки — `router.refresh()` в браузере. Значок непрочитанного
 * на плитках кабинета свеж по построению: эти страницы динамические и рисуются заново
 * при каждом заходе.
 */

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
    | "not_specialist"
    | "geo_invalid";
};

export type ProMessageResult = { ok: true; threadId: string; messageId?: string } | Fail;

/**
 * Уведомление второй стороне живёт в ядре ответа (`notifyProOther`, слайс FP): у
 * текста вести один автор, и вторая копия разошлась бы с первой (болезнь AU).
 */
const notifyOther = notifyProOther;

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

/**
 * Отправить точку на карте (слайс FP; ТЗ: «геолокация — например, точка, куда ехать»).
 *
 * Своё действие, а не параметр ответа: это другое высказывание, и подпись у него своя.
 * Координаты приходят из браузера — у него их и спрашивает человек нажатием, и это
 * законно: своих координат мы не храним (решение BG), а здесь он отправляет их сам.
 * (0,0) точкой не считается — это незаполненная форма, а не Атлантика.
 */
export async function sendProGeo(
  threadId: unknown,
  latRaw: unknown,
  lonRaw: unknown,
  labelRaw: unknown,
  bodyRaw?: unknown,
): Promise<ProMessageResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const id = typeof threadId === "string" ? threadId : "";
  const body = typeof bodyRaw === "string" ? bodyRaw.slice(0, PRO_BODY_CHARS + 1) : "";
  const geo = parseProGeo(latRaw, lonRaw, labelRaw);
  if (!geo) return { ok: false, reason: "geo_invalid" };

  const res = await postProReply({ userId, threadId: id, body, geo });
  if (!res.ok) return { ok: false, reason: res.reason };
  return { ok: true, threadId: res.threadId };
}

/**
 * Новые реплики разговора (починка FZ-2, 13.12.2026).
 *
 * Прежде опрос звал `router.refresh()`, и каждый тик сбрасывал кэш роутера — Next
 * заново префетчил все ссылки шапки и подвала, то есть 14 запросов к страницам на
 * один тик и ~56 в минуту в покое; человек упирался в меру nginx и видел 429.
 * Теперь опрос спрашивает только то, за чем пришёл, — ровно как в двух других
 * чатах проекта (BP, BQ).
 *
 * Третьей стороны у нитки нет: незваный получает пустой ответ, а не чужие строки
 * (правило BQ).
 */
export async function pollProThread(
  threadId: unknown,
  afterIso: unknown,
): Promise<{ ok: true; rows: ProViewRow[] } | { ok: false }> {
  const userId = await requireUserId();
  if (!userId) return { ok: false };
  const id = typeof threadId === "string" ? threadId : "";
  // Пустое «после» — законный ответ «принеси всё с начала»: так опрос начинает
  // работу, если строк на экране ещё нет.
  const after = typeof afterIso === "string" && afterIso ? new Date(afterIso) : null;
  if (after && Number.isNaN(after.getTime())) return { ok: false };
  const messages = await readProThreadSince(id, userId, after);
  if (!messages) return { ok: false };
  return { ok: true, rows: proViewRows(messages) };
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
/**
 * Общая часть обеих дверей **преподавателя** (слайс FL и рассылка группе GZ): потолки,
 * нитка, запись с пометкой занятия и уведомление ученику.
 *
 * Вынесено из `writeToClassStudent`, когда появилась вторая дверь: вторая копия сорока
 * строк разошлась бы с первой (правило BI, урок BX — дословно тот же разбор, по
 * которому живёт `postAsCustomer` выше).
 *
 * `limits: false` — для рассылки группе: её потолок считается **по занятию** (одна в
 * сутки, GZ), а «десять своих подряд без ответа» заперло бы объявление о переносе тому,
 * кто просто никогда не отвечает. Блокировка ниткой уважается всегда: закрытая
 * собеседником дверь закрыта и для рассылки.
 */
async function postAsSpecialist(input: {
  userId: string;
  studentId: string;
  body: string;
  classSlotId: string | null;
  limits: boolean;
}): Promise<{ ok: true; threadId: string; messageId: string } | Fail> {
  const { userId, studentId, body } = input;
  const thread = await prisma.specialistThread.findUnique({
    where: { specialistUserId_customerUserId: { specialistUserId: userId, customerUserId: studentId } },
    select: { id: true, blockedAt: true, blockedBySide: true },
  });

  const [todayCount, lastMessages] = await Promise.all([
    input.limits
      ? prisma.specialistMessage.count({
          where: { authorUserId: userId, side: "SPECIALIST", createdAt: { gte: startOfToday() } },
        })
      : Promise.resolve(0),
    input.limits && thread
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
    const message = await tx.specialistMessage.create({
      data: {
        threadId: row.id,
        side: "SPECIALIST",
        authorUserId: userId,
        body: body.trim(),
        // Пометка «по занятию» — из самой записи, а не из параметра (правило FI).
        classSlotId: input.classSlotId,
      },
      select: { id: true },
    });
    await tx.specialistThread.update({
      where: { id: row.id },
      data: { lastMessageAt: now, specialistReadAt: now },
    });
    return { ...row, messageId: message.id };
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

  return { ok: true, threadId: saved.id, messageId: saved.messageId };
}

/**
 * Домашнее задание ученику (слайс HS) — **та же дверь**, что рассылка группе, только
 * названная своим именем: маршрут задания должен знать номер записанного сообщения,
 * чтобы привязать к нему задачу, а второй реализации записи в нитку не заводим
 * (правило BI).
 *
 * `limits: false` по той же причине, что у рассылки: «десять своих подряд без ответа»
 * заперло бы задание тому, кто просто никогда не отвечает, а потолок у задания свой —
 * три в сутки на занятие (`HOMEWORK_DAILY_PER_SLOT`). Блокировка ниткой уважается
 * всегда: закрытая собеседником дверь закрыта и для задания.
 */
export async function postHomeworkToStudent(input: {
  userId: string;
  studentId: string;
  body: string;
  slotId: string;
}): Promise<{ ok: true; threadId: string; messageId: string } | Fail> {
  return postAsSpecialist({
    userId: input.userId,
    studentId: input.studentId,
    body: input.body,
    classSlotId: input.slotId,
    limits: false,
  });
}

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

  return postAsSpecialist({
    userId,
    studentId: booking.userId,
    body,
    classSlotId: booking.slot.id,
    limits: true,
  });
}

/**
 * Рассылка **группе занятия** (слайс GZ): одно сообщение уходит каждому выбранному в
 * его личную нитку с пометкой занятия.
 *
 * Своей ленты «сообщения группы» не заводим — это была бы шестая модель непрочитанного
 * (отказы BP, BQ, DB, DN, ED, FF). Адресат тут не «подписчик магазина» (у рассылки BG
 * своя аудитория и своя квота), а записавшийся на конкретное занятие, и разговор с ним
 * уже есть.
 *
 * Дверь открывает `slotManagedBy` — тот же гейт, что у отметки прихода и заметки:
 * назначенный инструктор своего занятия или носитель `classes: EDIT`. У личной двери
 * (`writeToClassStudent`) гейт у́же нарочно: там это разговор двух людей.
 *
 * Закрытая собеседником нитка пропускается и **называется числом** (правило BK о
 * молчаливом обрезании), а не роняет всю рассылку.
 */
export async function writeToClassGroup(input: {
  slotId: unknown;
  bookingIds: unknown;
  body: unknown;
}): Promise<
  | { ok: true; sent: number; skipped: number }
  | { ok: false; reason: ProPostReason | BulkReason | GroupSendReason | "unauth" | "forbidden" | "not_found" }
> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const slotId = typeof input.slotId === "string" ? input.slotId.trim() : "";
  const body = typeof input.body === "string" ? input.body.slice(0, PRO_BODY_CHARS + 1) : "";
  if (!slotId) return { ok: false, reason: "not_found" };
  const picked = validateBulkSelection(Array.isArray(input.bookingIds) ? (input.bookingIds as string[]) : []);
  if (!picked.ok) return { ok: false, reason: picked.reason };

  const slot = await prisma.classSlot.findUnique({
    where: { id: slotId },
    select: {
      id: true,
      companyId: true,
      startsAt: true,
      status: true,
      instructorUserId: true,
      groupMessageAt: true,
      point: { select: { id: true } },
    },
  });
  if (!slot) return { ok: false, reason: "not_found" };

  const { company, permissions, pointScope } = await getViewerCompanyById(slot.companyId);
  if (!company || company.suspendedAt || company.deletedAt) return { ok: false, reason: "forbidden" };
  const canEdit = canEditSection(permissions, "classes");
  if (!slotManagedBy(slot, { userId, canEdit })) return { ok: false, reason: "forbidden" };
  if (!pointScopeAllows(pointScope, slot.point?.id ?? null)) return { ok: false, reason: "forbidden" };

  const bookings = await prisma.classBooking.findMany({
    where: { id: { in: picked.ids }, slotId: slot.id, status: { not: "CANCELLED" } },
    select: { id: true, userId: true },
  });
  if (bookings.length === 0) return { ok: false, reason: "empty" };

  const gate = groupSendAllowed(slot, bookings.length);
  if (!gate.ok) return { ok: false, reason: gate.reason };

  let sent = 0;
  let skipped = 0;
  let firstFail: ProPostReason | null = null;
  for (const b of bookings) {
    const res = await postAsSpecialist({
      userId,
      studentId: b.userId,
      body,
      classSlotId: slot.id,
      limits: false,
    });
    if (res.ok) sent += 1;
    else {
      skipped += 1;
      firstFail = firstFail ?? (res.reason as ProPostReason);
    }
  }
  // Ни одному не ушло — это отказ формы со словами, а не «отправлено: 0» (правило BG).
  if (sent === 0) return { ok: false, reason: firstFail ?? "empty" };

  if (gate.counts) {
    await prisma.classSlot.update({ where: { id: slot.id }, data: { groupMessageAt: new Date() } });
  }
  await logCompanyAction({
    companyId: slot.companyId,
    actorUserId: userId,
    action: "CLASS_GROUP_MESSAGE",
    subject: `${sent}`,
    meta: { slotId: slot.id, sent, skipped },
  });
  return { ok: true, sent, skipped };
}
