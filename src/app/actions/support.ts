"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { ensureCase } from "@/lib/cases/ensure";
import { pickLocale } from "@/lib/locales";
import { parseSupportInput, supportCaseTitle, type SupportBlocker } from "@/lib/support/rules";
import { supportQuota } from "@/lib/support/read";

/**
 * Обращение в поддержку (слайс GY).
 *
 * Вход обязателен: анонимная дверь — дверь без обратного адреса, и ответить по ней
 * некому (правило BQ). Капчи нет по той же причине: вошедший уже прошёл дверь (AR).
 *
 * Предприятие называется только для смены и **не** даёт его команде видеть нитку:
 * нитку видит заявитель (правило AO, решение BV о колокольчике).
 */
export async function createSupportTicket(input: {
  topic: unknown;
  body: unknown;
  companyId?: string | null;
  locale?: string | null;
}): Promise<{ ok: true; ticketId: string; caseId: string | null } | { ok: false; reason: SupportBlocker | "unauth" | "failed" }> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return { ok: false, reason: "unauth" };

  const quota = await supportQuota(userId);
  const parsed = parseSupportInput({
    topic: input.topic,
    body: input.body,
    todayCount: quota.todayCount,
    openCount: quota.openCount,
  });
  if (!parsed.ok) return { ok: false, reason: parsed.reason };

  // Предприятие принимается, только если человек действительно в его команде:
  // «про мой магазин» о чужом магазине ввело бы смену в заблуждение.
  let companyId: string | null = null;
  if (typeof input.companyId === "string" && input.companyId) {
    const member = await prisma.companyMember.findFirst({
      where: { userId, companyId: input.companyId },
      select: { companyId: true },
    });
    companyId = member?.companyId ?? null;
  }

  // Язык кабинета человека, а не язык страницы: отвечать ему будут позже и в его
  // кабинете (прецедент письма сброса пароля).
  const me = await prisma.user.findUnique({
    where: { id: userId },
    select: { preferredLocale: true },
  });
  const locale = pickLocale(me?.preferredLocale ?? input.locale);

  try {
    const ticket = await prisma.supportTicket.create({
      data: { userId, topic: parsed.value.topic, body: parsed.value.body, companyId, locale },
      select: { id: true },
    });
    // Сбой заведения дела саму подачу не роняет (правило AN): обращение человека
    // дороже строки в очереди, осиротевшее подберёт `scripts/backfill-cases.ts`.
    const caseId = await ensureCase({
      subjectType: "SUPPORT",
      subjectId: ticket.id,
      title: supportCaseTitle(parsed.value.topic, parsed.value.body),
      applicantUserId: userId,
    });
    revalidatePath("/", "layout");
    return { ok: true, ticketId: ticket.id, caseId };
  } catch (err) {
    console.error("support ticket failed", err);
    return { ok: false, reason: "failed" };
  }
}
