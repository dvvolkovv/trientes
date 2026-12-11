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
import { parseProAttachments, type ProAttachment } from "@/lib/specialists/chat-media";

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
  /**
   * Последним в нитке стоит шаг заказа (слайс DE) — тогда список печатает его
   * словами на своём языке: текст карточки не хранится (решение DE).
   */
  previewEvent: string | null;
  /**
   * Последним стоит вложение или точка (слайс FP) — слова подставляет страница на
   * своём языке, как и у шага заказа: сообщение из одного снимка законно, и пустая
   * строка превью читалась бы как сбой.
   */
  previewMedia: "photo" | "file" | "voice" | "geo" | null;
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
        select: {
          body: true,
          deletedAt: true,
          orderEvent: true,
          attachments: true,
          geoLat: true,
        },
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
        previewEvent: last?.orderEvent ?? null,
        previewMedia:
          last && !last.deletedAt
            ? last.geoLat !== null
              ? "geo"
              : (parseProAttachments(last.attachments)[0]?.kind ?? null)
            : null,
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
  /** Кто закрыл (слайс FL): у сторон разные слова и разные кнопки. */
  blockedBySide: ProSide | null;
  blockReason: string | null;
  messages: {
    id: string;
    side: ProSide;
    body: string;
    deleted: boolean;
    createdAt: Date;
    mine: boolean;
    /** Шаг заказа вместо текста: карточка документа в разговоре (слайс DE). */
    orderId: string | null;
    orderEvent: string | null;
    orderNumber: number | null;
    /**
     * Пометка «по занятию» (слайс FK). Видят её **обе** стороны: предмет разговора назвал
     * ученик, и преподавателю он нужен не меньше — иначе непонятно, откуда этот
     * разговор. Время — в поясе занятия, как везде у расписания (правило BN).
     */
    slot: { id: string; name: string; startsAt: Date; timezone: string } | null;
    /** Вложения сообщения (слайс FP): фото, документ, голосовое. */
    attachments: ProAttachment[];
    /** Точка на карте: поля сообщения, а не вложение — это не файл. */
    geo: { lat: number; lon: number; label: string | null } | null;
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
      blockedBySide: true,
      blockReason: true,
      specialist: { select: { ...SIDE_USER_SELECT, specialistProfile: { select: { enabled: true } } } },
      customer: { select: { ...SIDE_USER_SELECT, specialistProfile: { select: { enabled: true } } } },
      messages: {
        orderBy: { createdAt: "asc" },
        take: PRO_PAGE,
        select: {
          id: true,
          side: true,
          body: true,
          deletedAt: true,
          createdAt: true,
          orderEvent: true,
          attachments: true,
          geoLat: true,
          geoLon: true,
          geoLabel: true,
          order: { select: { id: true, number: true } },
          classSlot: {
            select: { id: true, startsAt: true, timezone: true, product: { select: { name: true } } },
          },
        },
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
    // Пустая сторона у прежних строк читается как `SPECIALIST`: до слайса FL закрыть
    // мог только он, и выдумывать им другую сторону нельзя.
    blockedBySide: row.blockedAt ? ((row.blockedBySide ?? "SPECIALIST") as ProSide) : null,
    // Причина блокировки внутренняя: её видит тот, кто её написал (решение BQ).
    blockReason: row.blockedAt && (row.blockedBySide ?? "SPECIALIST") === side ? row.blockReason : null,
    messages: row.messages.map((m) => ({
      id: m.id,
      side: m.side,
      body: m.body,
      deleted: m.deletedAt !== null,
      createdAt: m.createdAt,
      mine: m.side === side,
      orderId: m.order?.id ?? null,
      orderEvent: m.orderEvent,
      orderNumber: m.order?.number ?? null,
      // Отозванное сообщение вложений не показывает: отзыв и значит «я этого не
      // говорил» (правило BP), а маршрут файла такому сообщению отвечает 404.
      attachments: m.deletedAt ? [] : parseProAttachments(m.attachments),
      geo:
        !m.deletedAt && m.geoLat !== null && m.geoLon !== null
          ? { lat: m.geoLat, lon: m.geoLon, label: m.geoLabel }
          : null,
      slot: m.classSlot
        ? {
            id: m.classSlot.id,
            name: m.classSlot.product.name,
            startsAt: m.classSlot.startsAt,
            timezone: m.classSlot.timezone,
          }
        : null,
    })),
  };
}
