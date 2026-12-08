"use server";

import { revalidatePath } from "next/cache";
import { unlink } from "node:fs/promises";
import { join } from "node:path";
import type { Prisma } from "@prisma/client";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { raiseAdminNotification } from "@/lib/cases/admin-notify";
import { hasQueueAccess } from "@/lib/authz/guard";
import { editorCompany } from "@/lib/products/editor-company";
import { can } from "@/lib/company-team/permissions";
import { slugCandidates, slugify } from "@/lib/slugify";
import { logCompanyAction } from "@/lib/company-team/journal";
import {
  expiryFrom,
  isMiniTerm,
  miniState,
  parseMiniInput,
  publishBlocker,
  MINI_DAILY_NEW,
  MINI_LIVE_MAX,
  type MiniInput,
  type MiniPublishBlocker,
  type MiniValues,
  type MiniRefusal,
} from "@/lib/mini/rules";
import { countLiveMinis, photoList } from "@/lib/mini/read";
import { moderateMini } from "@/lib/mini/moderate";
import { readPolicyRows } from "@/lib/policies/read";
import { policyForNewPassport } from "@/lib/policies/resolve";
import { policyPassportPatch } from "@/lib/policies/apply";

/** Свободный адрес паспорта — тот же приём, что при обычном заведении (BB). */
async function freeProductSlug(name: string): Promise<string> {
  const base = slugify(name, "product");
  for (const candidate of slugCandidates(base, 6)) {
    const taken = await prisma.product.findUnique({ where: { slug: candidate }, select: { id: true } });
    if (!taken) return candidate;
  }
  return `${base}-${Math.random().toString(36).slice(2, 6)}`;
}

async function requireUserId(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

function startOfToday(): Date {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

export type MiniFail = {
  ok: false;
  reason:
    | "unauth"
    | "not_found"
    | "daily_limit"
    | "moderation_flagged"
    | "reason_required"
    | "forbidden"
    | "already_moved"
    | "company_invalid"
    | MiniRefusal
    | MiniPublishBlocker;
};

export type MiniResult = { ok: true; id: string } | MiniFail;

/** Моё ли это объявление. Чужое читается как несуществующее: имени в нём не светим. */
async function ownRow(id: string, userId: string) {
  if (!id) return null;
  const row = await prisma.miniPassport.findUnique({
    where: { id },
    select: {
      id: true,
      authorUserId: true,
      title: true,
      description: true,
      categoryKey: true,
      unit: true,
      price: true,
      negotiable: true,
      handover: true,
      zoneLat: true,
      zoneLon: true,
      photos: true,
      videoUrl: true,
      termDays: true,
      publishedAt: true,
      expiresAt: true,
      soldOutAt: true,
      suspendedAt: true,
      movedToProductId: true,
      homeFoodAck: true,
    },
  });
  return row && row.authorUserId === userId ? row : null;
}

function dataFrom(values: MiniValues) {
  return {
    title: values.title,
    description: values.description,
    categoryKey: values.categoryKey,
    unit: values.unit,
    quantity: values.quantity,
    price: values.price,
    currency: values.currency,
    negotiable: values.negotiable,
    handover: values.handover,
    zoneLat: values.zoneLat,
    zoneLon: values.zoneLon,
    zoneLabel: values.zoneLabel,
    radiusKm: values.radiusKm,
    termDays: values.termDays,
    photos: values.photos as unknown as Prisma.InputJsonValue,
    videoUrl: values.videoUrl,
    homeFoodAck: values.homeFoodAck,
  };
}

/**
 * Завести объявление. Строка появляется уже на первом шаге мастера — но **не публичной**:
 * черновик видит только автор (решение DH о черновике паспорта). Суточный потолок
 * считается до работы (приём BC).
 */
export async function createMini(input: MiniInput): Promise<MiniResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };

  const parsed = parseMiniInput(input);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };

  const today = await prisma.miniPassport.count({
    where: { authorUserId: userId, createdAt: { gte: startOfToday() } },
  });
  if (today >= MINI_DAILY_NEW) return { ok: false, reason: "daily_limit" };

  const row = await prisma.miniPassport.create({
    data: { authorUserId: userId, ...dataFrom(parsed.values) },
    select: { id: true },
  });
  revalidatePath("/", "layout");
  return { ok: true, id: row.id };
}

/** Правка. Опубликованное правится без очереди: автор отвечает за свои слова сам. */
export async function saveMini(idRaw: unknown, input: MiniInput): Promise<MiniResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const id = typeof idRaw === "string" ? idRaw : "";
  const row = await ownRow(id, userId);
  if (!row) return { ok: false, reason: "not_found" };
  if (row.movedToProductId) return { ok: false, reason: "already_moved" };

  const parsed = parseMiniInput(input);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };

  await prisma.miniPassport.update({ where: { id: row.id }, data: dataFrom(parsed.values) });
  revalidatePath("/", "layout");
  return { ok: true, id: row.id };
}

/**
 * Публикация. Три проверки, и порядок их важен: сперва полнота (её человек поправит сам),
 * потом чужая служба модерации — платный и медленный вызов не делается ради объявления,
 * которое и так не пройдёт.
 *
 * Исходы модерации — § 2.5 спеки: помечено — отказ вслух; молчит — публикуем и зовём
 * модератора (дверь из-за чужой службы не запираем, правило AR).
 */
export async function publishMini(idRaw: unknown): Promise<MiniResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const id = typeof idRaw === "string" ? idRaw : "";
  const row = await ownRow(id, userId);
  if (!row) return { ok: false, reason: "not_found" };
  if (row.movedToProductId) return { ok: false, reason: "already_moved" };
  if (row.suspendedAt) return { ok: false, reason: "forbidden" };

  const photos = photoList(row.photos);
  const live = await countLiveMinis(userId, row.id);
  const blocker = publishBlocker({
    photos,
    zoneLat: row.zoneLat,
    zoneLon: row.zoneLon,
    handover: row.handover,
    price: row.price === null ? null : Number(row.price),
    negotiable: row.negotiable,
    categoryKey: row.categoryKey,
    homeFoodAck: row.homeFoodAck,
    liveCount: live,
  });
  if (blocker) return { ok: false, reason: blocker };

  const origin = process.env.PUBLIC_ORIGIN ?? "https://trientes.org";
  const verdict = await moderateMini({
    text: [row.title, row.description ?? ""].join("\n"),
    photoUrls: photos.map((p) => `${origin}${p}`),
  });
  if (verdict.verdict === "flagged") {
    await prisma.miniPassport.update({
      where: { id: row.id },
      data: { moderation: "flagged", moderationNote: verdict.note },
    });
    return { ok: false, reason: "moderation_flagged" };
  }

  const now = new Date();
  await prisma.miniPassport.update({
    where: { id: row.id },
    data: {
      publishedAt: row.publishedAt ?? now,
      expiresAt: expiryFrom(now, row.termDays),
      expiryNotifiedAt: null,
      soldOutAt: null,
      moderation: verdict.verdict,
      moderationNote: verdict.note,
    },
  });

  // Непроверенное объявление зовёт модератора — один повод на объект (правило AO):
  // служба молчала, значит решение остаётся человеку, а не исчезает в логе.
  if (verdict.verdict === "unchecked") {
    await notifyStaffAboutMini(row.id, row.title, `moderation unchecked: ${verdict.note ?? ""}`);
  }

  revalidatePath("/", "layout");
  return { ok: true, id: row.id };
}

/** Продлить — срок считается от сегодня, а не прибавляется к прошедшему. */
export async function renewMini(idRaw: unknown, termRaw?: unknown): Promise<MiniResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const id = typeof idRaw === "string" ? idRaw : "";
  const row = await ownRow(id, userId);
  if (!row) return { ok: false, reason: "not_found" };
  if (row.movedToProductId) return { ok: false, reason: "already_moved" };
  if (row.suspendedAt) return { ok: false, reason: "forbidden" };
  if (!row.publishedAt) return { ok: false, reason: "not_found" };

  const termDays = isMiniTerm(termRaw) ? Number(termRaw) : row.termDays;
  const live = await countLiveMinis(userId, row.id);
  if (live >= MINI_LIVE_MAX) return { ok: false, reason: "live_limit" };

  const now = new Date();
  await prisma.miniPassport.update({
    where: { id: row.id },
    data: {
      termDays,
      expiresAt: expiryFrom(now, termDays),
      expiryNotifiedAt: null,
      soldOutAt: null,
    },
  });
  revalidatePath("/", "layout");
  return { ok: true, id: row.id };
}

/** «Всё продано» — с карты уходит, в профиле автора остаётся (ТЗ 20.2). */
export async function setMiniSoldOut(idRaw: unknown, sold: unknown): Promise<MiniResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const id = typeof idRaw === "string" ? idRaw : "";
  const row = await ownRow(id, userId);
  if (!row) return { ok: false, reason: "not_found" };
  if (row.movedToProductId) return { ok: false, reason: "already_moved" };
  await prisma.miniPassport.update({
    where: { id: row.id },
    data: { soldOutAt: sold === false ? null : new Date() },
  });
  revalidatePath("/", "layout");
  return { ok: true, id: row.id };
}

/** Путь файла нашего медиа на диске — только под нашим корнем (приём CF). */
function miniMediaPath(url: string): string | null {
  const prefix = "/uploads/products/";
  if (!url.startsWith(prefix)) return null;
  const name = url.slice(prefix.length);
  if (!/^[A-Za-z0-9._-]+$/.test(name) || name.includes("..")) return null;
  const root = process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");
  return join(root, name);
}

/**
 * Удалить объявление. Удаляется **показ**, а файлы — только осиротевшие и только под нашим
 * корнем (дословно правило CF): один и тот же кадр бывает в двух объявлениях, и удаление
 * первого не должно гасить второе.
 */
export async function deleteMini(idRaw: unknown): Promise<MiniResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const id = typeof idRaw === "string" ? idRaw : "";
  const row = await ownRow(id, userId);
  if (!row) return { ok: false, reason: "not_found" };

  const mine = [...photoList(row.photos), row.videoUrl].filter((v): v is string => !!v);
  await prisma.miniPassport.delete({ where: { id: row.id } });

  if (mine.length > 0) {
    const others = await prisma.miniPassport.findMany({
      where: { authorUserId: userId },
      select: { photos: true, videoUrl: true },
    });
    const kept = new Set<string>();
    for (const o of others) {
      for (const p of photoList(o.photos)) kept.add(p);
      if (o.videoUrl) kept.add(o.videoUrl);
    }
    for (const url of mine) {
      if (kept.has(url)) continue;
      const path = miniMediaPath(url);
      if (!path) continue;
      // Пропавший файл удалению не мешает: строки уже нет, и падать тут незачем.
      await unlink(path).catch(() => {});
    }
  }

  revalidatePath("/", "layout");
  return { ok: true, id: row.id };
}

/**
 * Перенос в полный паспорт (ТЗ 20.4) — один шаг и только вперёд. Заводится **черновик**
 * паспорта (DH) плюс предложение предприятия (BC); объявление помечается перенесённым и
 * уходит с карты.
 *
 * Отзывы и история продаж не переносятся: их нет (§ 2.8 спеки), и обещать перенос того,
 * чего в данных не существует, нельзя.
 */
export async function moveMiniToProduct(idRaw: unknown, companyIdRaw: unknown): Promise<MiniResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const id = typeof idRaw === "string" ? idRaw : "";
  const companyId = typeof companyIdRaw === "string" ? companyIdRaw : "";
  const row = await ownRow(id, userId);
  if (!row) return { ok: false, reason: "not_found" };
  if (row.movedToProductId) return { ok: false, reason: "already_moved" };

  // Право то же, которым правится паспорт предприятия: перенос заводит паспорт и цену.
  // Калитка читает и статус предприятия, и надзор, и права нажавшего (BC/BE).
  const gate = await editorCompany(companyId, userId);
  if (!gate) return { ok: false, reason: "company_invalid" };
  if (gate.status !== "APPROVED" || gate.suspendedAt || gate.deletedAt) {
    return { ok: false, reason: "company_invalid" };
  }
  if (!can(gate.permissions, "products", "EDIT")) return { ok: false, reason: "forbidden" };

  const photos = photoList(row.photos);
  const policyRows = await readPolicyRows(gate.id);
  const now = new Date();
  const slug = await freeProductSlug(row.title);
  const product = await prisma.$transaction(async (tx) => {
    const created = await tx.product.create({
      data: {
        slug,
        name: row.title,
        kind: "GOODS",
        category: row.categoryKey,
        // Описание у паспорта обязательно, а у объявления — нет: пустое становится
        // названием, и человек допишет его в черновике (публикации это не мешает: DH
        // требует названия, категории и кадра).
        description: row.description ?? row.title,
        photos: photos as unknown as Prisma.InputJsonValue,
        createdByCompanyId: gate.id,
        // Политика предприятия (слайс ES): перенесённое объявление заводится по тем же
        // умолчаниям, что паспорт, заведённый мастером.
        ...policyPassportPatch(policyForNewPassport(policyRows, row.categoryKey)),
      },
      select: { id: true, slug: true },
    });
    if (row.price !== null) {
      await tx.productOffer.create({
        data: {
          companyId: gate.id,
          productId: created.id,
          price: row.price,
          currency: "EUR",
          unit: row.unit,
        },
      });
    }
    await tx.miniPassport.update({
      where: { id: row.id },
      data: { movedToProductId: created.id, movedAt: now },
    });
    return created;
  });

  await logCompanyAction({
    companyId: gate.id,
    actorUserId: userId,
    action: "PRODUCT_CREATED",
    subject: row.title,
  });

  revalidatePath("/", "layout");
  return { ok: true, id: product.id };
}

/**
 * Звонок сотрудникам платформы об объявлении.
 *
 * Один повод на объект не плодится, а **обновляется** и снова становится непрочитанным
 * (дословно правило AO): вторая жалоба на то же объявление — это не второй звонок, но и
 * не молчание, иначе человек слышит «спасибо, посмотрим», а сотрудник не узнаёт ничего.
 */
async function notifyStaffAboutMini(miniId: string, title: string, body: string): Promise<void> {
  try {
    const existing = await prisma.adminNotification.findMany({
      where: { kind: "MINI_REPORTED", subjectId: miniId },
      select: { id: true },
    });
    if (existing.length > 0) {
      await prisma.adminNotification.updateMany({
        where: { id: { in: existing.map((n) => n.id) } },
        data: { title, body, readAt: null, createdAt: new Date() },
      });
      return;
    }
    const staff = await prisma.user.findMany({
      where: { role: { in: ["ADMIN", "OWNER", "STAFF"] } },
      select: { id: true },
      take: 20,
    });
    const locale = "en";
    for (const s of staff) {
      await raiseAdminNotification(prisma, {
        userId: s.id,
        kind: "MINI_REPORTED",
        subjectId: miniId,
        title,
        body,
        alsoNotify: true,
        url: `${process.env.PUBLIC_ORIGIN ?? "https://trientes.org"}/${locale}/mini/${miniId}`,
      });
    }
  } catch (error) {
    // Сбой звонка работу не роняет (прецеденты `ensureCase` AN и `logCompanyAction` BE).
    console.error("mini_staff_notify_failed", miniId, error);
  }
}

/**
 * Жалоба на объявление. Своей таблицы жалоб нет, пока их не было ни одной (правило AT):
 * жалоба это звонок сотрудникам с причиной в теле. Снимает объявление **модератор**
 * (ниже), а не жалующийся: иначе конкурент снимал бы чужое объявление одним нажатием
 * (дословно разбор AQ и DM).
 */
export async function reportMini(idRaw: unknown, reasonRaw: unknown): Promise<MiniResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const id = typeof idRaw === "string" ? idRaw : "";
  const reason = typeof reasonRaw === "string" ? reasonRaw.trim().slice(0, 500) : "";
  if (reason.length < 3) return { ok: false, reason: "reason_required" };

  const row = await prisma.miniPassport.findUnique({
    where: { id },
    select: {
      id: true,
      title: true,
      publishedAt: true,
      expiresAt: true,
      soldOutAt: true,
      suspendedAt: true,
      movedToProductId: true,
    },
  });
  if (!row || miniState(row) !== "LIVE") return { ok: false, reason: "not_found" };

  await notifyStaffAboutMini(row.id, row.title, reason);
  return { ok: true, id: row.id };
}

/** Надзор: снять объявление вправе модератор очереди `products` (приём DM). */
export async function suspendMini(idRaw: unknown, reasonRaw: unknown): Promise<MiniResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  if (!(await hasQueueAccess("products", "APPROVE"))) return { ok: false, reason: "forbidden" };
  const id = typeof idRaw === "string" ? idRaw : "";
  const reason = typeof reasonRaw === "string" ? reasonRaw.trim().slice(0, 500) : "";
  if (reason.length < 3) return { ok: false, reason: "reason_required" };
  const row = await prisma.miniPassport.findUnique({ where: { id }, select: { id: true } });
  if (!row) return { ok: false, reason: "not_found" };
  await prisma.miniPassport.update({
    where: { id: row.id },
    data: { suspendedAt: new Date(), suspendReason: reason, suspendedById: userId },
  });
  revalidatePath("/", "layout");
  return { ok: true, id: row.id };
}

export async function restoreMini(idRaw: unknown): Promise<MiniResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  if (!(await hasQueueAccess("products", "APPROVE"))) return { ok: false, reason: "forbidden" };
  const id = typeof idRaw === "string" ? idRaw : "";
  const row = await prisma.miniPassport.findUnique({ where: { id }, select: { id: true } });
  if (!row) return { ok: false, reason: "not_found" };
  await prisma.miniPassport.update({
    where: { id: row.id },
    data: { suspendedAt: null, suspendReason: null, suspendedById: null },
  });
  revalidatePath("/", "layout");
  return { ok: true, id: row.id };
}
