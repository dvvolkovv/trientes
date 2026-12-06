import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { signCourseMedia } from "@/lib/courses/sign";
import {
  DEVICE_COOKIE,
  DEVICE_COOKIE_MAX_AGE,
  deviceLabel,
  hashDeviceKey,
  isDeviceKey,
  newDeviceKey,
} from "@/lib/courses/device";
import { canWatch } from "@/lib/courses/rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Ссылка на видео урока (слайс EC).
 *
 * Решение о праве принимает **сервер**, а отдаёт файл nginx по подписи: экран без этой
 * проверки не защита — серверная дверь вызывается прямым запросом (дыра BA).
 *
 * Бесплатный урок-превью отдаётся **и не вошедшему**: бесплатное значит бесплатное, а вход
 * ради превью отпугивает. Учёт устройств на превью не ведётся — он относится к обещанию
 * продавца, а не к открытой витрине.
 */
export async function POST(req: Request) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;

  const body = (await req.json().catch(() => null)) as { lessonId?: string } | null;
  const lessonId = body?.lessonId;
  if (!lessonId) return NextResponse.json({ error: "bad_request" }, { status: 400 });

  const lesson = await prisma.courseLesson.findUnique({
    where: { id: lessonId },
    select: {
      id: true,
      freePreview: true,
      videoPath: true,
      product: { select: { id: true, suspendedAt: true, deletedAt: true, mergedIntoId: true } },
    },
  });
  if (!lesson) return NextResponse.json({ error: "not_found" }, { status: 404 });
  // Снятый надзором или слитый паспорт смотреть нечего: страницы его нет (правило DV).
  if (lesson.product.suspendedAt || lesson.product.deletedAt || lesson.product.mergedIntoId) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const access = userId
    ? await prisma.courseAccess.findUnique({
        where: { productId_userId: { productId: lesson.product.id, userId } },
        select: { id: true, expiresAt: true, revokedAt: true, deviceLimit: true },
      })
    : null;

  // Ключ устройства: мягкий учёт, и мягкость названа словами на экране (честность AR).
  const cookieHeader = req.headers.get("cookie") ?? "";
  const existingKey = cookieHeader
    .split(";")
    .map((p) => p.trim())
    .find((p) => p.startsWith(`${DEVICE_COOKIE}=`))
    ?.slice(DEVICE_COOKIE.length + 1);
  const deviceKey = isDeviceKey(existingKey) ? existingKey : newDeviceKey();

  let deviceCount = 0;
  let deviceKnown = false;
  if (access && !lesson.freePreview) {
    const hash = hashDeviceKey(deviceKey);
    const [count, mine] = await Promise.all([
      prisma.courseDevice.count({ where: { accessId: access.id } }),
      prisma.courseDevice.findUnique({
        where: { accessId_keyHash: { accessId: access.id, keyHash: hash } },
        select: { id: true },
      }),
    ]);
    deviceCount = count;
    deviceKnown = Boolean(mine);
  }

  const decision = canWatch({
    lesson: { freePreview: lesson.freePreview, videoPath: lesson.videoPath },
    access,
    deviceCount,
    deviceKnown,
  });
  if (!decision.ok) {
    return NextResponse.json({ error: decision.reason }, { status: decision.reason === "need_access" ? 403 : 403 });
  }

  const signed = signCourseMedia(lesson.videoPath as string);
  // Нет ключа подписи — нет и двери: ссылка без подписи получила бы 403 от nginx, и
  // человек читал бы «не работает» вместо причины (правило BG о погасшей кнопке).
  if (!signed) return NextResponse.json({ error: "not_configured" }, { status: 503 });

  // Строку устройства заводим **после** решения: промахнувшийся мимо лимита не должен
  // занимать место в списке своих же устройств (приём «задача гасится последней» в AR).
  if (access && !lesson.freePreview) {
    const hash = hashDeviceKey(deviceKey);
    await prisma.courseDevice.upsert({
      where: { accessId_keyHash: { accessId: access.id, keyHash: hash } },
      create: { accessId: access.id, keyHash: hash, label: deviceLabel(req.headers.get("user-agent")) },
      update: { lastSeenAt: new Date() },
    });
  }

  const res = NextResponse.json({ url: signed.url, expiresAt: signed.expiresAt.toISOString() });
  res.cookies.set(DEVICE_COOKIE, deviceKey, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: DEVICE_COOKIE_MAX_AGE,
  });
  return res;
}
