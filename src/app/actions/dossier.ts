"use server";

import { revalidatePath } from "next/cache";
import { unlink } from "node:fs/promises";
import { join } from "node:path";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getViewerCompanyById } from "@/lib/business";
import { can } from "@/lib/company-team/permissions";
import { logCompanyAction } from "@/lib/company-team/journal";
import { notifyUser } from "@/lib/notify";
import { rawMessage } from "@/lib/messages-raw";
import { dossierRoot } from "@/lib/specialists/dossier-files";
import {
  DOSSIER_NOTE_MAX,
  parseDecision,
  requestRefusal,
  type Decision,
  type RequestRefusal,
} from "@/lib/specialists/dossier";
import { companyIsLive, countRequestsToday, readAccessRow } from "@/lib/specialists/dossier-read";

async function requireUserId(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

export type DossierResult<R extends string = string> = { ok: true } | { ok: false; reason: R };

/**
 * Удаление своей бумаги. Удаляется, а не архивируется: это бумага человека, а не
 * запись о случившемся событии (разбор CR о строке книги монет). Файл стираем
 * **только под нашим корнем** — чужого адреса у него не бывает (приём CF).
 *
 * Строки доступа при этом остаются: кому и когда было открыто — факт, и снос
 * бумаги его не отменяет.
 */
export async function deleteDossierDoc(docId: unknown): Promise<DossierResult<"unauth" | "not_found">> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const id = typeof docId === "string" ? docId : "";
  const doc = await prisma.specialistDocument.findFirst({
    where: { id, userId },
    select: { id: true, fileName: true },
  });
  if (!doc) return { ok: false, reason: "not_found" };
  await prisma.specialistDocument.delete({ where: { id: doc.id } });
  if (doc.fileName) {
    await unlink(join(dossierRoot(), userId, doc.fileName)).catch(() => {});
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

export type RequestAccessResult =
  | { ok: true }
  | { ok: false; reason: RequestRefusal | "unauth" | "not_found" };

/**
 * Запрос доступа к досье (ТЗ: «компания запрашивает доступ»).
 *
 * «Друзей» отдельной моделью не заводим — запрос и есть знакомство. Дверь
 * охраняют четыре вещи: право `hiring: EDIT` (тот же кадровик, которому CH
 * отдал приглашения), **залистованное и не снятое надзором** предприятие
 * (правило BI об отправке заказа предприятию платформы), один живой запрос на
 * пару и суточный потолок. Решает всё равно человек — это и есть уровень 2.
 */
export async function requestDossierAccess(input: {
  companyId: string;
  username: string;
  note?: string;
}): Promise<RequestAccessResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };

  const { company, permissions } = await getViewerCompanyById(input.companyId);
  if (!company) return { ok: false, reason: "not_found" };

  const target = await prisma.user.findFirst({
    where: { username: (input.username ?? "").trim().toLowerCase() },
    select: {
      id: true,
      preferredLocale: true,
      specialistProfile: { select: { enabled: true } },
      _count: { select: { specialistDocuments: true } },
    },
  });
  // Выключенный профиль не отдаётся ни страницей, ни картой — и просить у него
  // нечего: человек убрал себя из публичного (правило DB).
  if (!target || !target.specialistProfile?.enabled) return { ok: false, reason: "not_found" };

  const access = await readAccessRow(company.id, target.id);
  const refusal = requestRefusal({
    canHire: can(permissions, "hiring", "EDIT"),
    companyLive: await companyIsLive(company.id),
    requestsToday: await countRequestsToday(company.id),
    dossierDocs: target._count.specialistDocuments,
    self: target.id === userId,
    access,
  });
  if (refusal) return { ok: false, reason: refusal };

  const note = (input.note ?? "").trim().slice(0, DOSSIER_NOTE_MAX) || null;
  // Прежний отказ или отзыв не мешает спросить снова (дверь закрывает только
  // «больше не спрашивать»), поэтому строка одна на пару и переписывается.
  await prisma.dossierAccess.upsert({
    where: { companyId_specialistUserId: { companyId: company.id, specialistUserId: target.id } },
    create: {
      companyId: company.id,
      specialistUserId: target.id,
      status: "REQUESTED",
      requestedById: userId,
      note,
    },
    update: {
      status: "REQUESTED",
      scope: "ALL",
      requestedById: userId,
      note,
      requestedAt: new Date(),
      decidedAt: null,
      revokedAt: null,
      documents: { deleteMany: {} },
    },
  });

  await notifyRequested(target.id, target.preferredLocale, company.displayName);
  await logCompanyAction({
    companyId: company.id,
    actorUserId: userId,
    action: "DOSSIER_REQUESTED",
    subject: `@${(input.username ?? "").trim().toLowerCase()}`,
  });
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Весть о запросе — на языке кабинета специалиста (прецедент письма сброса
 * пароля): читать её ему. Сбой отправки запрос не роняет — строка уже в базе, и
 * человек увидит её в кабинете.
 */
async function notifyRequested(userId: string, locale: string | null, companyName: string) {
  try {
    const text = await rawMessage(locale, "notify.dossierRequest.text", { company: companyName });
    const subject = await rawMessage(locale, "notify.dossierRequest.subject", { company: companyName });
    void notifyUser({ source: "work", userId, text: `🎓 ${text}`, subject }).catch(() => {});
  } catch (e) {
    console.error("dossier request notify failed", e);
  }
}

export type DecideResult =
  | { ok: true }
  | {
      ok: false;
      reason: "unauth" | "not_found" | "decision_invalid" | "documents_required" | "unknown_document";
    };

/**
 * Решение человека: открыть целиком, открыть выбранные, отказать, отказать и
 * закрыть дверь. Решает **только хозяин досье** — предприятие тут не сторона.
 */
export async function decideDossierAccess(input: {
  accessId: string;
  decision: Decision;
  documentIds?: string[];
}): Promise<DecideResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };

  const row = await prisma.dossierAccess.findFirst({
    where: { id: input.accessId, specialistUserId: userId },
    select: { id: true, companyId: true, requestedById: true, company: { select: { displayName: true } } },
  });
  if (!row) return { ok: false, reason: "not_found" };

  const own = await prisma.specialistDocument.findMany({ where: { userId }, select: { id: true } });
  const parsed = parseDecision(String(input.decision), input.documentIds, own.map((d) => d.id));
  if (!parsed.ok) return { ok: false, reason: parsed.reason };

  await prisma.$transaction([
    prisma.dossierAccessDocument.deleteMany({ where: { accessId: row.id } }),
    prisma.dossierAccess.update({
      where: { id: row.id },
      data: {
        status: parsed.status,
        scope: parsed.scope,
        blocked: parsed.blocked,
        decidedAt: new Date(),
        revokedAt: null,
        ...(parsed.documentIds.length > 0
          ? { documents: { create: parsed.documentIds.map((documentId) => ({ documentId })) } }
          : {}),
      },
    }),
  ]);

  // Отвечаем тому, кто просил: безадресная весть будила бы всю команду (правило
  // AO о звонке без взявшего дело).
  if (row.requestedById) {
    await notifyDecision(row.requestedById, parsed.status === "GRANTED");
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

async function notifyDecision(userId: string, granted: boolean) {
  try {
    const row = await prisma.user.findUnique({ where: { id: userId }, select: { preferredLocale: true } });
    const key = granted ? "notify.dossierGranted" : "notify.dossierDenied";
    const text = await rawMessage(row?.preferredLocale ?? null, `${key}.text`);
    const subject = await rawMessage(row?.preferredLocale ?? null, `${key}.subject`);
    void notifyUser({ source: "work", userId, text: `🎓 ${text}`, subject }).catch(() => {});
  } catch (e) {
    console.error("dossier decision notify failed", e);
  }
}

/**
 * Отзыв доступа. ТЗ: «доступ можно отозвать в любой момент» — и он действует
 * сразу, потому что маршрут файла читает строку на каждом запросе (правило AS).
 * Строка остаётся: по журналу должно читаться, кому и когда было открыто.
 */
export async function revokeDossierAccess(accessId: unknown): Promise<DossierResult<"unauth" | "not_found">> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const res = await prisma.dossierAccess.updateMany({
    where: { id: typeof accessId === "string" ? accessId : "", specialistUserId: userId, status: "GRANTED" },
    data: { status: "REVOKED", revokedAt: new Date() },
  });
  if (res.count === 0) return { ok: false, reason: "not_found" };
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Снятие «больше не спрашивать». Дверь закрыл человек — он же её и открывает:
 * необратимый запрет был бы строже, чем нужно, а передумать здесь нормально.
 */
export async function unblockDossierCompany(accessId: unknown): Promise<DossierResult<"unauth" | "not_found">> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const res = await prisma.dossierAccess.updateMany({
    where: { id: typeof accessId === "string" ? accessId : "", specialistUserId: userId, blocked: true },
    data: { blocked: false },
  });
  if (res.count === 0) return { ok: false, reason: "not_found" };
  revalidatePath("/", "layout");
  return { ok: true };
}
