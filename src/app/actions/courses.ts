"use server";

import { revalidatePath } from "next/cache";
import { unlink } from "node:fs/promises";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { canWrite, editorCompany } from "@/lib/products/editor-company";
import { editKind } from "@/lib/products/rules";
import { logCompanyAction } from "@/lib/company-team/journal";
import { lessonFilePath } from "@/lib/courses/media";
import {
  MAX_LESSONS,
  accessExpiry,
  isCourseKind,
  nextPosition,
  parseLessonInput,
  type LessonInput,
} from "@/lib/courses/rules";

type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });

async function requireUser() {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

/**
 * Калитка уроков — та же, что у правки паспорта **напрямую**: урок это часть вещи, а не
 * предложение продавца. Предложение правки (`revision`) тут не годится: файл нельзя
 * положить «на рассмотрение хозяину» — он уже занял место на диске.
 */
async function courseGate(companyId: string, productId: string, userId: string) {
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "products")) return { ok: false as const, reason: "forbidden" };
  const product = await prisma.product.findFirst({
    where: { id: productId, deletedAt: null },
    select: {
      id: true,
      slug: true,
      name: true,
      kind: true,
      publishedAt: true,
      ownerCompanyId: true,
      createdByCompanyId: true,
      suspendedAt: true,
      mergedIntoId: true,
      deletedAt: true,
    },
  });
  if (!product) return { ok: false as const, reason: "not_found" };
  if (editKind(product, gate, null) !== "direct") return { ok: false as const, reason: "forbidden" };
  if (!isCourseKind(product.kind)) return { ok: false as const, reason: "not_a_course" };
  return { ok: true as const, product, gate };
}

export async function saveLesson(
  companyId: string,
  productId: string,
  lessonId: string | null,
  input: LessonInput,
) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const g = await courseGate(companyId, productId, userId);
  if (!g.ok) return fail(g.reason);

  const v = parseLessonInput(input);
  if (!v.ok) return fail(v.reason);

  const lessons = await prisma.courseLesson.findMany({ where: { productId }, select: { id: true, position: true } });
  if (!lessonId && lessons.length >= MAX_LESSONS) return fail("too_many_lessons");

  if (lessonId) {
    const existing = lessons.find((l) => l.id === lessonId);
    if (!existing) return fail("not_found");
    await prisma.courseLesson.update({ where: { id: lessonId }, data: v.values });
  } else {
    await prisma.courseLesson.create({
      data: { productId, position: nextPosition(lessons), ...v.values },
    });
  }
  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: lessonId ? "COURSE_LESSON_UPDATED" : "COURSE_LESSON_ADDED",
    subject: `${g.product.name} · ${v.values.title}`,
  });
  revalidatePath(`/[locale]/product/${g.product.slug}`, "page");
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/products/${productId}`, "page");
  return { ok: true as const };
}

/** Порядок правится обменом соседей: перетаскивание мышью пальцем не работает (AN, CE). */
export async function moveLesson(companyId: string, productId: string, lessonId: string, dir: "up" | "down") {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const g = await courseGate(companyId, productId, userId);
  if (!g.ok) return fail(g.reason);

  const lessons = await prisma.courseLesson.findMany({
    where: { productId },
    orderBy: { position: "asc" },
    select: { id: true, position: true },
  });
  const i = lessons.findIndex((l) => l.id === lessonId);
  if (i < 0) return fail("not_found");
  const j = dir === "up" ? i - 1 : i + 1;
  if (j < 0 || j >= lessons.length) return fail("edge");

  await prisma.$transaction([
    prisma.courseLesson.update({ where: { id: lessons[i].id }, data: { position: lessons[j].position } }),
    prisma.courseLesson.update({ where: { id: lessons[j].id }, data: { position: lessons[i].position } }),
  ]);
  revalidatePath(`/[locale]/product/${g.product.slug}`, "page");
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/products/${productId}`, "page");
  return { ok: true as const };
}

/**
 * Урок удаляется вместе с файлом — в отличие от паспорта, который не удаляется никогда
 * (BB): паспорт это карточка мира, а урок — содержимое, которое продавец заменяет. Файл
 * стираем **только под нашим корнем** (приём CF): чужой адрес не наш.
 */
export async function deleteLesson(companyId: string, productId: string, lessonId: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const g = await courseGate(companyId, productId, userId);
  if (!g.ok) return fail(g.reason);

  const lesson = await prisma.courseLesson.findFirst({
    where: { id: lessonId, productId },
    select: { id: true, title: true, videoPath: true },
  });
  if (!lesson) return fail("not_found");

  await prisma.courseLesson.delete({ where: { id: lesson.id } });
  if (lesson.videoPath) {
    const path = lessonFilePath(lesson.videoPath);
    if (path) await unlink(path).catch(() => {});
  }
  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "COURSE_LESSON_DELETED",
    subject: `${g.product.name} · ${lesson.title}`,
  });
  revalidatePath(`/[locale]/product/${g.product.slug}`, "page");
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/products/${productId}`, "page");
  return { ok: true as const };
}

/**
 * Рука продавца: подарок, продажа по бумаге, перенос. Второй путь к той же выдаче — но
 * автор значения один (`CourseAccess`), и условия берутся с живого предложения, как в
 * пути из чека.
 */
export async function grantCourseAccess(companyId: string, productId: string, identifier: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const g = await courseGate(companyId, productId, userId);
  if (!g.ok) return fail(g.reason);

  const who = identifier.trim().toLowerCase().replace(/^@/, "");
  if (!who) return fail("identifier_required");
  const person = await prisma.user.findFirst({
    where: who.includes("@") ? { email: who } : { username: who },
    select: { id: true, username: true },
  });
  // Громко: продавец набирает имя входа покупателя, и молчаливый отказ оставил бы его
  // ждать доступа, которого никто не выдал (прецедент сброса пароля BQ/AO).
  if (!person) return fail("person_not_found");

  const offer = await prisma.productOffer.findUnique({
    where: { companyId_productId: { companyId, productId } },
    select: { id: true, courseAccessDays: true, courseDeviceLimit: true },
  });

  const existing = await prisma.courseAccess.findUnique({
    where: { productId_userId: { productId, userId: person.id } },
    select: { id: true, revokedAt: true },
  });
  if (existing && !existing.revokedAt) return fail("already_granted");

  const now = new Date();
  const data = {
    companyId,
    source: "MANUAL" as const,
    saleId: null,
    offerId: offer?.id ?? null,
    expiresAt: accessExpiry(offer?.courseAccessDays ?? null, now),
    deviceLimit: offer?.courseDeviceLimit ?? null,
    grantedById: userId,
    revokedAt: null,
    revokedReason: null,
  };
  if (existing) {
    await prisma.courseAccess.update({ where: { id: existing.id }, data });
  } else {
    await prisma.courseAccess.create({ data: { productId, userId: person.id, ...data } });
  }

  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "COURSE_ACCESS_GRANTED",
    subject: `${g.product.name} · @${person.username ?? who}`,
  });
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/products/${productId}`, "page");
  return { ok: true as const };
}

export async function revokeCourseAccess(companyId: string, accessId: string, reason: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "products")) return fail("forbidden");

  const note = reason.trim();
  // Причина обязательна: человек увидит её на месте курса, и «доступ закрыт» без слов
  // через месяц не значит ничего (порог причины отказа — три знака, как во всём проекте).
  if (note.length < 3) return fail("reason_required");

  const access = await prisma.courseAccess.findFirst({
    where: { id: accessId, companyId, revokedAt: null },
    select: { id: true, productId: true, product: { select: { name: true } }, user: { select: { username: true } } },
  });
  if (!access) return fail("not_found");

  await prisma.courseAccess.update({
    where: { id: access.id },
    data: { revokedAt: new Date(), revokedReason: note },
  });
  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "COURSE_ACCESS_REVOKED",
    subject: `${access.product.name} · @${access.user.username ?? ""}`,
    meta: { reason: note },
  });
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/products/${access.productId}`, "page");
  return { ok: true as const };
}

/**
 * Отвязать своё устройство. Это право **человека**, а не продавца: лимит считается мягко,
 * и единственный честный выход из «мест нет» — убрать своё же старое устройство (приём
 * «выйти на других устройствах» в BT).
 */
export async function unlinkCourseDevice(deviceId: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const device = await prisma.courseDevice.findFirst({
    where: { id: deviceId, access: { userId } },
    select: { id: true, access: { select: { productId: true } } },
  });
  if (!device) return fail("not_found");
  await prisma.courseDevice.delete({ where: { id: device.id } });
  revalidatePath(`/[locale]/cabinet/courses/${device.access.productId}`, "page");
  return { ok: true as const };
}
