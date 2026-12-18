import { prisma } from "@/lib/prisma";
import { isOpen } from "@/lib/cases/types";
import { SUPPORT_PER_DAY } from "./rules";
import type { SupportTopic } from "@prisma/client";

/**
 * Свои обращения глазами человека (слайс GY).
 *
 * Строка несёт идентификатор **дела**, а не обращения: переписка живёт ниткой дела
 * (AO), и открывать человеку нечего, кроме неё. Дела у обращения может не быть —
 * заведение дела не роняет саму подачу (правило AN), и такая строка честно идёт без
 * ссылки, а не прячется.
 */
export type SupportRow = {
  id: string;
  topic: SupportTopic;
  body: string;
  createdAt: Date;
  state: "open" | "waitingYou" | "resolved" | "closed";
  closedReason: string | null;
  caseId: string | null;
};

export async function readMySupport(userId: string): Promise<SupportRow[]> {
  const tickets = await prisma.supportTicket.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      topic: true,
      body: true,
      createdAt: true,
      resolvedAt: true,
      closedAt: true,
      closedReason: true,
    },
  });
  if (tickets.length === 0) return [];

  const cases = await prisma.complianceCase.findMany({
    where: { subjectType: "SUPPORT", subjectId: { in: tickets.map((t) => t.id) } },
    select: { id: true, subjectId: true, status: true },
  });
  const byTicket = new Map(cases.map((c) => [c.subjectId, c]));

  return tickets.map((t) => {
    const c = byTicket.get(t.id) ?? null;
    const state: SupportRow["state"] = t.closedAt
      ? t.resolvedAt
        ? "resolved"
        : "closed"
      : // «Ждём ваш ответ» — то же состояние дела, которым останавливаются часы срока
        // (AO): человек должен видеть, что мяч у него.
        c && isOpen(c.status) && c.status === "WAITING_APPLICANT"
        ? "waitingYou"
        : "open";
    return {
      id: t.id,
      topic: t.topic,
      body: t.body,
      createdAt: t.createdAt,
      state,
      closedReason: t.closedReason,
      caseId: c?.id ?? null,
    };
  });
}

/** Сколько обращений человек уже отправил за сутки и сколько открыто. */
export async function supportQuota(
  userId: string,
): Promise<{ todayCount: number; openCount: number; left: number }> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [todayCount, openCount] = await Promise.all([
    prisma.supportTicket.count({ where: { userId, createdAt: { gte: since } } }),
    prisma.supportTicket.count({ where: { userId, closedAt: null } }),
  ]);
  return { todayCount, openCount, left: Math.max(0, SUPPORT_PER_DAY - todayCount) };
}
