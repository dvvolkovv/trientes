/**
 * Чтение ниток «человек ↔ специалист» (слайс DB).
 *
 * Одна страница на обе стороны: кто я в этой нитке, считается из самой нитки
 * (`sideOf`), а не выбирается в адресе. Две страницы — «мои специалисты» и «мои
 * заказчики» — это две копии одного списка, которые разошлись бы по виду.
 */

import { prisma } from "@/lib/prisma";
import { PRO_PAGE, sideOf, unreadFor, type ProSide } from "@/lib/specialists/messages";
import { specialistDisplayName } from "@/lib/specialists/read";

const SIDE_USER_SELECT = {
  id: true,
  username: true,
  firstName: true,
  lastName: true,
  name: true,
  image: true,
} as const;

export type ProThreadRow = {
  id: string;
  /** Моя сторона: от неё зависят и слова на экране, и чьё непрочитанное считать. */
  side: ProSide;
  otherName: string;
  otherUsername: string;
  otherAvatar: string | null;
  lastMessageAt: Date;
  /** Последнее сообщение одной строкой — список без него не читается глазом. */
  preview: string;
  unread: boolean;
  blocked: boolean;
};

export async function listProThreads(userId: string): Promise<ProThreadRow[]> {
  const rows = await prisma.specialistThread.findMany({
    where: { OR: [{ specialistUserId: userId }, { customerUserId: userId }] },
    orderBy: { lastMessageAt: "desc" },
    take: 100,
    select: {
      id: true,
      specialistUserId: true,
      customerUserId: true,
      specialistReadAt: true,
      customerReadAt: true,
      lastMessageAt: true,
      blockedAt: true,
      specialist: { select: SIDE_USER_SELECT },
      customer: { select: SIDE_USER_SELECT },
      messages: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { body: true, deletedAt: true },
      },
    },
  });

  return rows.flatMap((row) => {
    const side = sideOf(row, userId);
    if (!side) return [];
    const other = side === "SPECIALIST" ? row.customer : row.specialist;
    const last = row.messages[0];
    return [
      {
        id: row.id,
        side,
        otherName: specialistDisplayName(other) || (other.username ?? ""),
        otherUsername: other.username ?? "",
        otherAvatar: other.image,
        lastMessageAt: row.lastMessageAt,
        preview: last ? (last.deletedAt ? "" : last.body.replace(/\s+/g, " ").slice(0, 120)) : "",
        unread: unreadFor(row, side),
        blocked: row.blockedAt !== null,
      },
    ];
  });
}

/** Сколько ниток ждут лично меня — число на плитку кабинета. */
export async function proUnreadThreads(userId: string): Promise<number> {
  const rows = await prisma.specialistThread.findMany({
    where: { OR: [{ specialistUserId: userId }, { customerUserId: userId }] },
    select: {
      specialistUserId: true,
      customerUserId: true,
      specialistReadAt: true,
      customerReadAt: true,
      lastMessageAt: true,
    },
  });
  return rows.filter((row) => {
    const side = sideOf(row, userId);
    return side !== null && unreadFor(row, side);
  }).length;
}

export type ProThreadView = {
  id: string;
  side: ProSide;
  otherName: string;
  otherUsername: string;
  otherAvatar: string | null;
  /** Есть ли у второй стороны включённый профиль: тогда из нитки ведёт его карточка. */
  otherIsSpecialist: boolean;
  blocked: boolean;
  blockReason: string | null;
  messages: {
    id: string;
    side: ProSide;
    body: string;
    deleted: boolean;
    createdAt: Date;
    mine: boolean;
  }[];
};

export async function readProThread(id: string, userId: string): Promise<ProThreadView | null> {
  const row = await prisma.specialistThread.findUnique({
    where: { id },
    select: {
      id: true,
      specialistUserId: true,
      customerUserId: true,
      blockedAt: true,
      blockReason: true,
      specialist: { select: { ...SIDE_USER_SELECT, specialistProfile: { select: { enabled: true } } } },
      customer: { select: { ...SIDE_USER_SELECT, specialistProfile: { select: { enabled: true } } } },
      messages: {
        orderBy: { createdAt: "asc" },
        take: PRO_PAGE,
        select: { id: true, side: true, body: true, deletedAt: true, createdAt: true },
      },
    },
  });
  if (!row) return null;
  const side = sideOf(row, userId);
  // Третьей стороны у нитки нет: незваный не читает её вовсе (правило BQ).
  if (!side) return null;
  const other = side === "SPECIALIST" ? row.customer : row.specialist;
  return {
    id: row.id,
    side,
    otherName: specialistDisplayName(other) || (other.username ?? ""),
    otherUsername: other.username ?? "",
    otherAvatar: other.image,
    otherIsSpecialist: other.specialistProfile?.enabled === true,
    blocked: row.blockedAt !== null,
    // Причина блокировки внутренняя: заказчик видит только, что разговор закрыт
    // (дословно решение BQ).
    blockReason: side === "SPECIALIST" ? row.blockReason : null,
    messages: row.messages.map((m) => ({
      id: m.id,
      side: m.side,
      body: m.body,
      deleted: m.deletedAt !== null,
      createdAt: m.createdAt,
      mine: m.side === side,
    })),
  };
}
