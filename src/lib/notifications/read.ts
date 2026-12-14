/**
 * Чтение общего потока (слайс GH). Лента личная, поэтому непрочитанное считается
 * на человека (приём чата команды BP), а не на сторону.
 */

import { prisma } from "@/lib/prisma";
import { isNotifySource, type NotifySource } from "@/lib/notifications/sources";

export const FEED_PAGE = 50;

export type FeedRow = {
  id: string;
  source: NotifySource;
  companyId: string | null;
  companyName: string | null;
  title: string;
  body: string | null;
  url: string | null;
  channels: string[];
  heldReason: string | null;
  createdAt: Date;
  readAt: Date | null;
};

/** Отбор по источнику: чужое значение — это «без отбора» (правило DC). */
export function parseSourceFilter(raw: unknown): NotifySource | null {
  return isNotifySource(raw) ? raw : null;
}

export async function countUnread(userId: string): Promise<number> {
  return prisma.userNotification.count({ where: { userId, readAt: null } });
}

export async function readFeed(
  userId: string,
  opts: { source?: NotifySource | null; take?: number } = {},
): Promise<FeedRow[]> {
  const rows = await prisma.userNotification.findMany({
    where: { userId, ...(opts.source ? { source: opts.source } : {}) },
    orderBy: { createdAt: "desc" },
    take: opts.take ?? FEED_PAGE,
    select: {
      id: true,
      source: true,
      companyId: true,
      title: true,
      body: true,
      url: true,
      channels: true,
      heldReason: true,
      createdAt: true,
      readAt: true,
      company: { select: { displayName: true, legalName: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    // Незнакомый источник показываем как есть, а не прячем: лента неизменяема, и
    // строка старого вида должна остаться читаемой (правило журнала).
    source: (isNotifySource(r.source) ? r.source : "platform") as NotifySource,
    companyId: r.companyId,
    companyName: r.company ? r.company.displayName || r.company.legalName : null,
    title: r.title,
    body: r.body,
    url: r.url,
    channels: r.channels,
    heldReason: r.heldReason,
    createdAt: r.createdAt,
    readAt: r.readAt,
  }));
}

/** Сколько записей по каждому источнику — числа на плитках отбора. */
export async function countBySource(userId: string): Promise<Record<string, number>> {
  const rows = await prisma.userNotification.groupBy({
    by: ["source"],
    where: { userId },
    _count: { _all: true },
  });
  const out: Record<string, number> = {};
  for (const r of rows) out[r.source] = r._count._all;
  return out;
}
