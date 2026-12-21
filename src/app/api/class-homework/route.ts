import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile, unlink, rm } from "node:fs/promises";
import { join } from "node:path";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getViewerCompanyById, canEditSection } from "@/lib/business";
import { pointScopeAllows } from "@/lib/company-team/permissions";
import { logCompanyAction } from "@/lib/company-team/journal";
import { slotManagedBy } from "@/lib/classes/rules";
import { validateBulkSelection } from "@/lib/classes/roster-actions";
import {
  HOMEWORK_PHOTOS_MAX,
  HOMEWORK_PHOTO_BYTES,
  homeworkQuotaLeft,
  homeworkTargetAllowed,
  parseHomework,
  type HomeworkPhoto,
} from "@/lib/classes/homework";
import { homeworkRoot } from "@/lib/classes/homework-root";
import { sniffChatMedia } from "@/lib/specialists/chat-media";
import { postHomeworkToStudent } from "@/app/actions/specialist-messages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Домашнее задание после занятия (слайс HS, ТЗ «тренер даёт домашнее задание одному
 * ученику или всей группе»).
 *
 * Маршрут, а не серверное действие, по той же причине, что у вложений переписки (FP):
 * действие файлов не принимает, а список имён, пришедший из браузера, означал бы
 * «припиши к заданию вот эти файлы». Имена придумывает тот, кто их записал.
 *
 * Доставка идёт **той же дверью**, что рассылка группе (`postHomeworkToStudent` →
 * `postAsSpecialist`): у записи в нитку один автор (правило BI).
 */
export async function POST(req: Request) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "bad_form" }, { status: 400 });

  const slotId = String(form.get("slotId") ?? "").trim();
  const parsed = parseHomework({ body: form.get("body"), linkUrl: form.get("link") });
  if (!parsed.ok) return NextResponse.json({ error: parsed.reason }, { status: 400 });
  const picked = validateBulkSelection(form.getAll("bookingId").map((v) => String(v)));
  if (!picked.ok) return NextResponse.json({ error: picked.reason }, { status: 400 });

  // Калитка — та же, что у отметки прихода и рассылки: назначенный инструктор своего
  // занятия или носитель `classes: EDIT` (правило BF). Спрашивается **в самой двери**, а
  // не только на экране (дыра BA).
  const slot = await prisma.classSlot.findUnique({
    where: { id: slotId },
    select: {
      id: true,
      companyId: true,
      instructorUserId: true,
      startsAt: true,
      status: true,
      point: { select: { id: true } },
      product: { select: { name: true } },
    },
  });
  if (!slot) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const { company, permissions, pointScope } = await getViewerCompanyById(slot.companyId);
  if (!company || company.suspendedAt || company.deletedAt) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const canEdit = canEditSection(permissions, "classes");
  if (!slotManagedBy(slot, { userId, canEdit })) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  if (!pointScopeAllows(pointScope, slot.point?.id ?? null)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  // Потолок считается **до** работы (приём BC) и по самим строкам: своей колонки под
  // счётчик не заводим (решение BZ).
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  const todayCount = await prisma.classHomework.count({
    where: { slotId: slot.id, createdAt: { gte: dayStart } },
  });
  if (homeworkQuotaLeft(todayCount) <= 0) {
    return NextResponse.json({ error: "too_many_today" }, { status: 429 });
  }

  const bookings = await prisma.classBooking.findMany({
    where: { id: { in: picked.ids }, slotId: slot.id },
    select: { id: true, userId: true, status: true },
  });
  const targets = bookings.filter(homeworkTargetAllowed);
  if (targets.length === 0) return NextResponse.json({ error: "empty" }, { status: 400 });

  const files = form.getAll("file").filter((f): f is File => f instanceof File && f.size > 0);
  // Пачка, не влезающая в потолок, отвергается **до** загрузки: принять половину и
  // промолчать о второй — молчаливая потеря файлов (находка живого прогона CE).
  if (files.length > HOMEWORK_PHOTOS_MAX) return NextResponse.json({ error: "too_many" }, { status: 400 });

  const liveCount = await prisma.classBooking.count({
    where: { slotId: slot.id, status: { not: "CANCELLED" } },
  });
  const toGroup = targets.length > 1 || targets.length >= liveCount;

  const homeworkId = `hw_${randomBytes(12).toString("hex")}`;
  const dir = join(homeworkRoot(), homeworkId);
  const photos: HomeworkPhoto[] = [];
  const written: string[] = [];
  const bail = async (error: string, status: number) => {
    await Promise.all(written.map((n) => unlink(join(dir, n)).catch(() => undefined)));
    return NextResponse.json({ error }, { status });
  };

  try {
    for (const file of files) {
      const bytes = Buffer.from(await file.arrayBuffer());
      // Тип — по **первым байтам** (правило BB); `svg` в списке нет вовсе. Видео нашим
      // файлом не принимаем (разборы DE и FP) — для него есть поле ссылки.
      const sniffed = sniffChatMedia(bytes.subarray(0, 16));
      if (!sniffed || sniffed.kind !== "photo") return await bail("bad_type", 400);
      if (bytes.length > HOMEWORK_PHOTO_BYTES) return await bail("too_large", 400);
      const name = `${randomBytes(12).toString("hex")}.${sniffed.ext}`;
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, name), bytes);
      written.push(name);
      photos.push({ name, filename: file.name || name, size: bytes.length, mime: sniffed.mime });
    }

    const homework = await prisma.classHomework.create({
      data: {
        id: homeworkId,
        slotId: slot.id,
        companyId: slot.companyId,
        authorUserId: userId,
        body: parsed.value.body,
        linkUrl: parsed.value.linkUrl,
        attachments: photos.length > 0 ? photos : undefined,
        toGroup,
      },
      select: { id: true },
    });

    let sent = 0;
    let skipped = 0;
    for (const b of targets) {
      const res = await postHomeworkToStudent({
        userId,
        studentId: b.userId,
        body: parsed.value.body,
        slotId: slot.id,
      });
      // Закрытая собеседником нитка пропускается и **называется числом** (правило BK), а
      // не роняет всё задание: остальные ученики его ждут.
      await prisma.classHomeworkTask.create({
        data: {
          homeworkId: homework.id,
          studentUserId: b.userId,
          bookingId: b.id,
          messageId: res.ok ? res.messageId : null,
        },
      });
      if (res.ok) sent += 1;
      else skipped += 1;
    }

    await logCompanyAction({
      companyId: slot.companyId,
      actorUserId: userId,
      action: "CLASS_HOMEWORK_SENT",
      // Подпись строки журнала — человеческая: журнал читают рассказом (дефекты BI, BB).
      subject: slot.product.name,
      meta: { slotId: slot.id, homeworkId: homework.id, sent, skipped, toGroup },
    });

    return NextResponse.json({ ok: true, homeworkId: homework.id, sent, skipped });
  } catch (error) {
    console.error("class_homework_failed", slotId, error);
    // Сорвалось посреди — убираем за собой каталог целиком: сирот не оставляем.
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
