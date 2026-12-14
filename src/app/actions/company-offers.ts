"use server";

import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getViewerCompanyById } from "@/lib/business";
import { can, parsePermissions, permissionsFor } from "@/lib/company-team/permissions";
import { raiseAdminNotification } from "@/lib/cases/admin-notify";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";
import { countOffersToday } from "@/lib/specialists/offers-read";
import {
  OFFER_MESSAGES_MAX,
  canDecide,
  canReply,
  isCvScope,
  isOfferKind,
  parseOfferReason,
  parseOfferText,
  sendBlocker,
  type OfferTextRefusal,
  type SendBlocker,
} from "@/lib/specialists/offers";

/**
 * Предложения предприятия специалисту (слайс GG).
 *
 * Страницу отсюда не обновляем `revalidatePath`-ом — дословно починка GB: он
 * сбрасывает весь кэш роутера и даёт шторм префетчей, а инвалидировать ему в
 * этом проекте нечего. Экран обновляет сам вызвавший (`router.refresh()`), а
 * страницы кабинета динамические и рисуются заново при каждом заходе.
 */

const SITE_ORIGIN = process.env.PUBLIC_ORIGIN ?? process.env.SITE_ORIGIN ?? "https://trientes.org";
/** Сколько знаков уходит в весть: остальное человек прочтёт в разговоре. */
const EXCERPT = 300;

type Fail = {
  ok: false;
  reason:
    | "unauth"
    | "not_found"
    | "forbidden"
    | "company_unavailable"
    | "kind_invalid"
    | "reason_required"
    | "too_many_messages"
    | NonNullable<SendBlocker>
    | OfferTextRefusal;
};
export type OfferActionResult = { ok: true; id: string } | Fail;

async function requireUserId(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

/**
 * Калитка стороны предприятия: право `hiring` плюс живой листинг. Одна на все
 * действия предприятия — забытая проверка в новой двери падала бы молча
 * (правило BE об обязательном разделе у `canWrite`).
 */
async function companyGate(
  companyId: string,
  level: "VIEW" | "EDIT",
): Promise<{ ok: true; userId: string; name: string } | Fail> {
  const { userId, company, permissions } = await getViewerCompanyById(companyId);
  if (!userId) return { ok: false, reason: "unauth" };
  if (!company) return { ok: false, reason: "not_found" };
  if (!can(permissions, "hiring", level)) return { ok: false, reason: "forbidden" };
  if (company.status !== "APPROVED" || company.suspendedAt) {
    return { ok: false, reason: "company_unavailable" };
  }
  return { ok: true, userId, name: company.displayName };
}

async function notifyPerson(input: {
  userId: string;
  key: "offer" | "reply" | "cvAsked";
  companyName: string;
  offerId: string;
  body: string;
}): Promise<void> {
  try {
    const user = await prisma.user.findUnique({
      where: { id: input.userId },
      select: { id: true, preferredLocale: true },
    });
    if (!user) return;
    const locale = pickLocale(user.preferredLocale);
    const url = `${SITE_ORIGIN}/${locale}/cabinet/offers/${input.offerId}`;
    const vars = { company: input.companyName };
    const subject = await rawMessage(locale, `notify.companyOffer.${input.key}.subject`, vars);
    const body = await rawMessage(locale, `notify.companyOffer.${input.key}.body`, vars);
    const excerpt = input.body.length > EXCERPT ? `${input.body.slice(0, EXCERPT)}…` : input.body;
    await notifyUser({ source: "work", userId: user.id, subject, text: [body, excerpt, url].join("\n\n"), url });
  } catch (error) {
    // Сбой вести работу не роняет (прецеденты `ensureCase` AN и `logCompanyAction` BE).
    console.error("company_offer_notify_failed", input.offerId, error);
  }
}

/** Предложение предприятия человеку. Переписывает только отклонённое (правило GG). */
export async function sendCompanyOffer(input: {
  companyId: unknown;
  userId: unknown;
  kind: unknown;
  serviceId?: unknown;
  message: unknown;
}): Promise<OfferActionResult> {
  const companyId = typeof input.companyId === "string" ? input.companyId : "";
  const targetUserId = typeof input.userId === "string" ? input.userId : "";
  if (!companyId || !targetUserId) return { ok: false, reason: "not_found" };

  const gate = await companyGate(companyId, "EDIT");
  if (!gate.ok) return gate;
  if (!isOfferKind(input.kind)) return { ok: false, reason: "kind_invalid" };
  const text = parseOfferText(input.message);
  if (!text.ok) return { ok: false, reason: text.reason };

  const [person, existing, sentToday] = await Promise.all([
    prisma.user.findUnique({
      where: { id: targetUserId },
      select: {
        id: true,
        preferredLocale: true,
        specialistProfile: { select: { enabled: true, openToOffers: true } },
      },
    }),
    prisma.companyOffer.findUnique({
      where: { companyId_specialistUserId: { companyId, specialistUserId: targetUserId } },
      select: { id: true, status: true, blocked: true },
    }),
    countOffersToday(companyId),
  ]);
  if (!person) return { ok: false, reason: "not_found" };

  const blocker = sendBlocker({
    personOpen: Boolean(person.specialistProfile?.enabled && person.specialistProfile.openToOffers),
    existing: existing ? { status: existing.status, blocked: existing.blocked } : null,
    sentToday,
  });
  if (blocker) return { ok: false, reason: blocker };

  // Направление называет предприятие, но принадлежит оно человеку: чужое в
  // строку не попадёт (то же правило, что у `companyIds` в GF).
  const serviceId = typeof input.serviceId === "string" && input.serviceId ? input.serviceId : null;
  const service = serviceId
    ? await prisma.specialistService.findFirst({
        where: { id: serviceId, userId: targetUserId },
        select: { id: true },
      })
    : null;

  const data = {
    kind: input.kind,
    status: "SENT" as const,
    message: text.text,
    serviceId: service?.id ?? null,
    sentById: gate.userId,
    decidedAt: null,
    lastMessageAt: new Date(),
    companyReadAt: new Date(),
    personReadAt: null,
    // Повторное предложение после отказа — новый разговор: прежний ответ и
    // открытое CV к нему не относятся (прецеденты AY и EF).
    cvScope: null,
    cvSentAt: null,
    cvRevokedAt: null,
    reportedAt: null,
    reportReason: null,
  };

  const offer = await prisma.companyOffer.upsert({
    where: { companyId_specialistUserId: { companyId, specialistUserId: targetUserId } },
    create: { companyId, specialistUserId: targetUserId, ...data },
    update: data,
  });
  // Прежние реплики отклонённого разговора не держим: новая строка — новое
  // обращение, и чужой старый ответ в ней читался бы как сегодняшний.
  if (existing) await prisma.companyOfferMessage.deleteMany({ where: { offerId: offer.id } });

  await notifyPerson({
    userId: targetUserId,
    key: "offer",
    companyName: gate.name,
    offerId: offer.id,
    body: text.text,
  });
  return { ok: true, id: offer.id };
}

/** Решение человека: принять или отклонить. Отказ требует слов (правило AP). */
export async function decideCompanyOffer(
  idRaw: unknown,
  accept: unknown,
  reasonRaw?: unknown,
): Promise<OfferActionResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const id = typeof idRaw === "string" ? idRaw : "";
  const offer = await prisma.companyOffer.findFirst({
    where: { id, specialistUserId: userId },
    select: { id: true, status: true, blocked: true, company: { select: { displayName: true } } },
  });
  if (!offer) return { ok: false, reason: "not_found" };
  if (!canDecide({ status: offer.status, blocked: offer.blocked })) {
    return { ok: false, reason: "not_found" };
  }

  const yes = accept === true || accept === "true";
  if (!yes) {
    const reason = parseOfferReason(reasonRaw);
    if (!reason.ok) return { ok: false, reason: "reason_required" };
    await prisma.$transaction([
      prisma.companyOffer.update({
        where: { id: offer.id },
        data: { status: "DECLINED", decidedAt: new Date(), personReadAt: new Date() },
      }),
      prisma.companyOfferMessage.create({
        data: { offerId: offer.id, side: "PERSON", authorUserId: userId, body: reason.text },
      }),
    ]);
    return { ok: true, id: offer.id };
  }

  await prisma.companyOffer.update({
    where: { id: offer.id },
    data: { status: "ACCEPTED", decidedAt: new Date(), personReadAt: new Date() },
  });
  return { ok: true, id: offer.id };
}

/** Реплика в разговоре по предложению — своей стороной, какой бы она ни была. */
export async function replyToCompanyOffer(
  idRaw: unknown,
  bodyRaw: unknown,
): Promise<OfferActionResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const id = typeof idRaw === "string" ? idRaw : "";

  const offer = await prisma.companyOffer.findUnique({
    where: { id },
    select: {
      id: true,
      status: true,
      blocked: true,
      companyId: true,
      specialistUserId: true,
      company: { select: { displayName: true } },
      _count: { select: { messages: true } },
    },
  });
  if (!offer) return { ok: false, reason: "not_found" };

  const mine = offer.specialistUserId === userId;
  let side: "PERSON" | "COMPANY" = "PERSON";
  let companyName = offer.company.displayName;
  if (!mine) {
    const gate = await companyGate(offer.companyId, "EDIT");
    if (!gate.ok) return gate.reason === "not_found" ? { ok: false, reason: "not_found" } : gate;
    side = "COMPANY";
    companyName = gate.name;
  }

  const text = parseOfferText(bodyRaw);
  if (!text.ok) return { ok: false, reason: text.reason };
  if (!canReply({ status: offer.status, blocked: offer.blocked })) {
    return { ok: false, reason: "blocked_by_person" };
  }
  if (offer._count.messages >= OFFER_MESSAGES_MAX) {
    return { ok: false, reason: "too_many_messages" };
  }

  const now = new Date();
  await prisma.$transaction([
    prisma.companyOfferMessage.create({
      data: { offerId: offer.id, side, authorUserId: userId, body: text.text },
    }),
    prisma.companyOffer.update({
      where: { id: offer.id },
      data: {
        lastMessageAt: now,
        ...(side === "PERSON" ? { personReadAt: now } : { companyReadAt: now }),
      },
    }),
  ]);

  if (side === "COMPANY") {
    await notifyPerson({
      userId: offer.specialistUserId,
      key: "reply",
      companyName,
      offerId: offer.id,
      body: text.text,
    });
  } else {
    await notifyCompanyStaff(offer.companyId, offer.id, companyName);
  }
  return { ok: true, id: offer.id };
}

/**
 * Весть предприятию об ответе человека. Адресат — носители права `hiring`:
 * колокольчика у мерчанта нет (`AdminNotification` — таблица сотрудников
 * платформы, решение BF), поэтому пишем каналами, как приглашение в команду.
 */
async function notifyCompanyStaff(companyId: string, offerId: string, companyName: string): Promise<void> {
  try {
    const members = await prisma.companyMember.findMany({
      where: { companyId },
      select: {
        userId: true,
        role: true,
        teamRole: { select: { permissions: true } },
        user: { select: { preferredLocale: true } },
      },
      take: 20,
    });
    for (const m of members) {
      const perms = permissionsFor({
        role: m.role,
        rolePermissions: m.teamRole ? parsePermissions(m.teamRole.permissions) : null,
      });
      if (!can(perms, "hiring", "EDIT")) continue;
      const locale = pickLocale(m.user.preferredLocale);
      const url = `${SITE_ORIGIN}/${locale}/cabinet/companies/${companyId}/specialists/${offerId}`;
      const subject = await rawMessage(locale, "notify.companyOffer.personReplied.subject", {
        company: companyName,
      });
      const body = await rawMessage(locale, "notify.companyOffer.personReplied.body", {
        company: companyName,
      });
      await notifyUser({ source: "work", userId: m.userId, subject, text: [body, url].join("\n\n"), url });
    }
  } catch (error) {
    console.error("company_offer_staff_notify_failed", offerId, error);
  }
}

/** «Больше не писать» и снятие запрета — право человека (приём DF). */
export async function blockCompanyOffers(
  idRaw: unknown,
  blocked: unknown,
): Promise<OfferActionResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const id = typeof idRaw === "string" ? idRaw : "";
  const offer = await prisma.companyOffer.findFirst({
    where: { id, specialistUserId: userId },
    select: { id: true, status: true },
  });
  if (!offer) return { ok: false, reason: "not_found" };
  const want = blocked === true || blocked === "true";
  await prisma.companyOffer.update({
    where: { id: offer.id },
    data: {
      blocked: want,
      // Закрытая дверь — это и отказ: держать предложение «ждущим» после неё
      // значило бы звать человека решать то, что он уже решил.
      ...(want && offer.status === "SENT"
        ? { status: "DECLINED" as const, decidedAt: new Date() }
        : {}),
    },
  });
  return { ok: true, id: offer.id };
}

/** Жалоба платформе. Снимает предприятие только человек платформы (разбор DM). */
export async function reportCompanyOffer(
  idRaw: unknown,
  reasonRaw: unknown,
): Promise<OfferActionResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const id = typeof idRaw === "string" ? idRaw : "";
  const offer = await prisma.companyOffer.findFirst({
    where: { id, specialistUserId: userId },
    select: { id: true, company: { select: { id: true, displayName: true } } },
  });
  if (!offer) return { ok: false, reason: "not_found" };
  const reason = parseOfferReason(reasonRaw);
  if (!reason.ok) return { ok: false, reason: "reason_required" };

  await prisma.companyOffer.update({
    where: { id: offer.id },
    data: { reportedAt: new Date(), reportReason: reason.text },
  });

  try {
    const title = `Offer from ${offer.company.displayName}`;
    const existing = await prisma.adminNotification.findMany({
      where: { kind: "COMPANY_OFFER_REPORTED", subjectId: offer.id },
      select: { id: true },
    });
    if (existing.length > 0) {
      // Один повод на объект не плодится, а обновляется (правило AO).
      await prisma.adminNotification.updateMany({
        where: { id: { in: existing.map((n) => n.id) } },
        data: { title, body: reason.text, readAt: null, createdAt: new Date() },
      });
    } else {
      const staff = await prisma.user.findMany({
        where: { role: { in: ["ADMIN", "OWNER", "STAFF"] } },
        select: { id: true },
        take: 20,
      });
      for (const s of staff) {
        await raiseAdminNotification(prisma, {
          userId: s.id,
          kind: "COMPANY_OFFER_REPORTED",
          subjectId: offer.id,
          title,
          body: reason.text,
          alsoNotify: true,
          url: `${SITE_ORIGIN}/en/admin/companies/${offer.company.id}`,
        });
      }
    }
  } catch (error) {
    console.error("company_offer_report_notify_failed", offer.id, error);
  }
  return { ok: true, id: offer.id };
}

/**
 * «Отправить CV» и отзыв доступа — оба действия человека (ТЗ § «CV в чате»).
 * Документы досье этой дверью не открываются: у них своя (DF) со своим журналом
 * просмотров, и второй путь к тем же файлам разошёлся бы с первым (правило BI).
 */
export async function shareCvWithCompany(
  idRaw: unknown,
  scopeRaw: unknown,
): Promise<OfferActionResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const id = typeof idRaw === "string" ? idRaw : "";
  const offer = await prisma.companyOffer.findFirst({
    where: { id, specialistUserId: userId },
    select: { id: true, status: true, blocked: true, companyId: true },
  });
  if (!offer) return { ok: false, reason: "not_found" };
  // Открывать резюме закрытому разговору незачем: отказ — его конец.
  if (!canReply({ status: offer.status, blocked: offer.blocked })) {
    return { ok: false, reason: "blocked_by_person" };
  }
  if (!isCvScope(scopeRaw)) return { ok: false, reason: "kind_invalid" };
  await prisma.companyOffer.update({
    where: { id: offer.id },
    data: { cvScope: scopeRaw, cvSentAt: new Date(), cvRevokedAt: null },
  });
  return { ok: true, id: offer.id };
}

export async function revokeCvFromCompany(idRaw: unknown): Promise<OfferActionResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const id = typeof idRaw === "string" ? idRaw : "";
  const offer = await prisma.companyOffer.findFirst({
    where: { id, specialistUserId: userId },
    select: { id: true },
  });
  if (!offer) return { ok: false, reason: "not_found" };
  await prisma.companyOffer.update({
    where: { id: offer.id },
    data: { cvRevokedAt: new Date() },
  });
  return { ok: true, id: offer.id };
}

/** Прочтение — по стороне: первый прочитавший гасит значок смене (AO/BQ). */
export async function markOfferRead(idRaw: unknown): Promise<{ ok: boolean }> {
  const userId = await requireUserId();
  if (!userId) return { ok: false };
  const id = typeof idRaw === "string" ? idRaw : "";
  const offer = await prisma.companyOffer.findUnique({
    where: { id },
    select: { id: true, companyId: true, specialistUserId: true },
  });
  if (!offer) return { ok: false };
  if (offer.specialistUserId === userId) {
    await prisma.companyOffer.update({ where: { id }, data: { personReadAt: new Date() } });
    return { ok: true };
  }
  const gate = await companyGate(offer.companyId, "VIEW");
  if (!gate.ok) return { ok: false };
  await prisma.companyOffer.update({ where: { id }, data: { companyReadAt: new Date() } });
  return { ok: true };
}
