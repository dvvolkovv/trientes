"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getViewerCompanyById, canEditSection } from "@/lib/business";
import { pointScopeAllows } from "@/lib/company-team/permissions";
import { logCompanyAction } from "@/lib/company-team/journal";
import { canMarkAttendance, slotManagedBy } from "@/lib/classes/rules";
import {
  contactRequestAllowed,
  contactsShareable,
  type ContactRequestReason,
} from "@/lib/classes/contacts";
import {
  splitRemindable,
  validateBulkSelection,
  type BulkReason,
} from "@/lib/classes/roster-actions";
import { notifyContactsRequested, notifyManualReminder } from "@/lib/classes/notify";

/**
 * Рабочий лист группы (слайс GZ): контакты по согласию, напоминание рукой, отметка
 * прихода пачкой.
 *
 * Калитка спрашивается **в самом действии**, а не только на экране: серверное действие
 * вызывается прямым запросом (дыра, которую живой прогон BA нашёл у `startMfaEnrollment`).
 */
type Fail<R extends string> = { ok: false; reason: R | "unauth" | "forbidden" | "not_found" };

async function viewer(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

/**
 * Кто вправе работать с этим занятием: назначенный инструктор своего слота или носитель
 * `classes: EDIT` — тот же гейт, что у отметки прихода и заметки (FL). Второго правила
 * не заводим.
 */
async function slotGate(slotId: string) {
  const userId = await viewer();
  if (!userId) return { ok: false as const, reason: "unauth" as const };
  const slot = await prisma.classSlot.findUnique({
    where: { id: slotId },
    select: {
      id: true,
      companyId: true,
      startsAt: true,
      endsAt: true,
      timezone: true,
      status: true,
      capacity: true,
      bookedSeats: true,
      instructorUserId: true,
      groupMessageAt: true,
      point: { select: { id: true } },
      product: { select: { name: true } },
    },
  });
  if (!slot) return { ok: false as const, reason: "not_found" as const };
  const { company, permissions, pointScope } = await getViewerCompanyById(slot.companyId);
  if (!company || company.suspendedAt || company.deletedAt) return { ok: false as const, reason: "forbidden" as const };
  const canEdit = canEditSection(permissions, "classes");
  if (!slotManagedBy(slot, { userId, canEdit })) return { ok: false as const, reason: "forbidden" as const };
  if (!pointScopeAllows(pointScope, slot.point?.id ?? null)) return { ok: false as const, reason: "forbidden" as const };
  return { ok: true as const, userId, slot, company: { id: company.id, name: company.displayName }, canEdit };
}

/**
 * Студия просит у ученика телефон и почту (слайс GZ, путь 3 макета).
 *
 * Сама просьба контактов не открывает — открывает их человек у себя в кабинете. Повтор
 * не раньше суток: просьба раз в час это давление (`CONTACT_REQUEST_GAP_MS`).
 */
export async function requestStudentContacts(input: {
  slotId: string;
  studentUserId: string;
}): Promise<{ ok: true } | Fail<ContactRequestReason | "no_contacts">> {
  const gate = await slotGate(input.slotId);
  if (!gate.ok) return { ok: false, reason: gate.reason };

  const booking = await prisma.classBooking.findUnique({
    where: { slotId_userId: { slotId: gate.slot.id, userId: input.studentUserId } },
    select: { id: true, user: { select: { id: true, username: true, email: true, phone: true, preferredLocale: true } } },
  });
  if (!booking) return { ok: false, reason: "not_found" };
  // Просить то, чего у человека нет, незачем: кнопки там нет вовсе, а прямой вызов
  // отвечает словами (правило BI).
  if (!contactsShareable(booking.user)) return { ok: false, reason: "no_contacts" };

  const row = await prisma.studentContactShare.findUnique({
    where: { companyId_studentUserId: { companyId: gate.slot.companyId, studentUserId: input.studentUserId } },
    select: { sharedAt: true, requestedAt: true },
  });
  const allowed = contactRequestAllowed(row);
  if (!allowed.ok) return { ok: false, reason: allowed.reason };

  const now = new Date();
  await prisma.studentContactShare.upsert({
    where: { companyId_studentUserId: { companyId: gate.slot.companyId, studentUserId: input.studentUserId } },
    create: {
      companyId: gate.slot.companyId,
      studentUserId: input.studentUserId,
      requestedAt: now,
      requestedById: gate.userId,
    },
    update: { requestedAt: now, requestedById: gate.userId },
  });
  await notifyContactsRequested({
    userId: input.studentUserId,
    companyName: gate.company.name,
  });
  await logCompanyAction({
    companyId: gate.slot.companyId,
    actorUserId: gate.userId,
    action: "CLASS_CONTACTS_REQUESTED",
    // Подпись строки журнала — человек, а не его номер: журнал читают рассказом
    // (дефекты BI, BB, EQ), а номер нужен разбору и уезжает в `meta`.
    subject: `@${booking.user.username ?? "—"}`,
    meta: { slotId: gate.slot.id, studentUserId: input.studentUserId },
  });
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Ученик открывает или закрывает студии свои телефон и почту (слайс GZ, путь 2 макета).
 *
 * Согласие — его решение, поэтому отзыв всегда возможен и действует **тем же запросом**:
 * контакты читаются на момент показа (правило FJ). Чужое предприятие читается как
 * несуществующее (правило DH).
 */
export async function setContactSharing(
  companyIdRaw: unknown,
  share: unknown,
): Promise<{ ok: true; shared: boolean } | Fail<"no_contacts">> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };
  const companyId = typeof companyIdRaw === "string" ? companyIdRaw.trim() : "";
  if (!companyId) return { ok: false, reason: "not_found" };

  // Дверь открывает факт записи: согласие даётся студии, у которой человек занимается.
  const booking = await prisma.classBooking.findFirst({
    where: { userId, slot: { companyId } },
    select: { id: true },
  });
  if (!booking) return { ok: false, reason: "not_found" };

  const me = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, phone: true } });
  const wanted = share === true;
  if (wanted && !contactsShareable(me ?? { email: null, phone: null })) {
    return { ok: false, reason: "no_contacts" };
  }

  const now = new Date();
  await prisma.studentContactShare.upsert({
    where: { companyId_studentUserId: { companyId, studentUserId: userId } },
    create: { companyId, studentUserId: userId, sharedAt: wanted ? now : null },
    update: wanted ? { sharedAt: now, revokedAt: null } : { sharedAt: null, revokedAt: now },
  });
  revalidatePath("/", "layout");
  return { ok: true, shared: wanted };
}

/**
 * Напоминание о занятии рукой (слайс GZ).
 *
 * Это уведомление, а не сообщение: автоматическое уже уходит за два часа (DZ), и ручное
 * идёт тем же источником. Свой штамп (`manualRemindedAt`) — чужой трогать нельзя, иначе
 * автоматическое не уйдёт вовсе. Не чаще раза в сутки на запись; пропущенные **названы
 * числом** (правило BK).
 */
export async function remindClassStudents(input: {
  slotId: string;
  bookingIds: string[];
}): Promise<{ ok: true; sent: number; skipped: number } | Fail<BulkReason>> {
  const gate = await slotGate(input.slotId);
  if (!gate.ok) return { ok: false, reason: gate.reason };
  const picked = validateBulkSelection(input.bookingIds ?? []);
  if (!picked.ok) return { ok: false, reason: picked.reason };

  const rows = await prisma.classBooking.findMany({
    where: { id: { in: picked.ids }, slotId: gate.slot.id },
    select: { id: true, userId: true, status: true, manualRemindedAt: true },
  });
  if (rows.length === 0) return { ok: false, reason: "empty" };
  const { send, skipped } = splitRemindable(rows);
  if (send.length === 0) return { ok: true, sent: 0, skipped };

  const now = new Date();
  await prisma.classBooking.updateMany({ where: { id: { in: send } }, data: { manualRemindedAt: now } });
  await notifyManualReminder({
    userIds: rows.filter((r) => send.includes(r.id)).map((r) => r.userId),
    productName: gate.slot.product.name,
    companyName: gate.company.name,
    slot: gate.slot,
  });
  await logCompanyAction({
    companyId: gate.slot.companyId,
    actorUserId: gate.userId,
    action: "CLASS_GROUP_REMINDED",
    subject: `${send.length}`,
    meta: { slotId: gate.slot.id, sent: send.length, skipped },
  });
  revalidatePath("/", "layout");
  return { ok: true, sent: send.length, skipped };
}

/**
 * Отметка прихода пачкой (слайс GZ): то же правило, что у одной записи
 * (`canMarkAttendance`), просто применённое к выбранным — второй копии правила не
 * заводим (правило BI).
 */
export async function markClassAttendanceBulk(input: {
  slotId: string;
  bookingIds: string[];
  status: "ATTENDED" | "NO_SHOW";
}): Promise<{ ok: true; marked: number; skipped: number } | Fail<BulkReason | "status_invalid">> {
  const gate = await slotGate(input.slotId);
  if (!gate.ok) return { ok: false, reason: gate.reason };
  if (input.status !== "ATTENDED" && input.status !== "NO_SHOW") return { ok: false, reason: "status_invalid" };
  const picked = validateBulkSelection(input.bookingIds ?? []);
  if (!picked.ok) return { ok: false, reason: picked.reason };

  const now = new Date();
  const rows = await prisma.classBooking.findMany({
    where: { id: { in: picked.ids }, slotId: gate.slot.id },
    select: { id: true, status: true },
  });
  const allowed = rows.filter((r) => canMarkAttendance(r, gate.slot, now)).map((r) => r.id);
  const skipped = rows.length - allowed.length;
  if (allowed.length === 0) return { ok: true, marked: 0, skipped };

  await prisma.classBooking.updateMany({
    where: { id: { in: allowed } },
    data: { status: input.status, markedAt: now, markedById: gate.userId },
  });
  await logCompanyAction({
    companyId: gate.slot.companyId,
    actorUserId: gate.userId,
    action: "CLASS_ATTENDANCE_MARKED",
    subject: `${allowed.length}`,
    meta: { slotId: gate.slot.id, status: input.status, marked: allowed.length, skipped },
  });
  revalidatePath("/", "layout");
  return { ok: true, marked: allowed.length, skipped };
}
