import { NextResponse } from "next/server";
import { Readable } from "node:stream";
import { createWriteStream } from "node:fs";
import { mkdir, unlink } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { redis } from "@/lib/redis";
import { canWrite, editorCompany } from "@/lib/products/editor-company";
import { editKind } from "@/lib/products/rules";
import { COURSE_MEDIA_ROOT, isMp4Head, lessonFilePath, newLessonFileName } from "@/lib/courses/media";
import { DAILY_LESSON_UPLOADS, MAX_LESSON_BYTES, isCourseKind } from "@/lib/courses/rules";
import { notifyNewLesson } from "@/lib/courses/notify";
import { registerMediaAsset } from "@/lib/media/consent";
import { rightsConfirmed } from "@/lib/media/rights";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Видео урока (слайс EC).
 *
 * Тело запроса — **сам файл**, а не `multipart/form-data`: урок это сотни мегабайт, и
 * `req.formData()` читает их в память, то есть первая же загрузка убила бы веб с потолком
 * 1 ГБ. Поэтому поток прямо на диск, а у nginx на этом адресе свой `client_max_body_size`
 * и `proxy_request_buffering off` (глобальные 10 МБ защищают остальные двери).
 *
 * Тип читается **по первым байтам** (`ftyp`, правило BB), а не по заявленному: файл потом
 * отдаёт nginx. Имя придумываем мы — это и единственная защита пути склейки (приём AO).
 */
export async function POST(req: Request) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const url = new URL(req.url);
  const companyId = url.searchParams.get("companyId") ?? "";
  const lessonId = url.searchParams.get("lessonId") ?? "";
  if (!companyId || !lessonId) return NextResponse.json({ error: "bad_request" }, { status: 400 });

  // Согласие на права (ТЗ ядра 12.7, слайс EK). Тело запроса — сам файл, поэтому флаг
  // приходит в адресе, а не полем формы; дверь без него закрыта (правило BE).
  if (!rightsConfirmed(url.searchParams.get("rights"))) {
    return NextResponse.json({ error: "rights_required" }, { status: 400 });
  }

  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "products")) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const lesson = await prisma.courseLesson.findUnique({
    where: { id: lessonId },
    select: {
      id: true,
      videoPath: true,
      notifiedAt: true,
      product: {
        select: {
          id: true,
          kind: true,
          publishedAt: true,
          ownerCompanyId: true,
          createdByCompanyId: true,
          suspendedAt: true,
          mergedIntoId: true,
          deletedAt: true,
        },
      },
    },
  });
  if (!lesson) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (editKind(lesson.product, gate, null) !== "direct" || !isCourseKind(lesson.product.kind)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  // Потолок суточный и в Redis: нет Redis — потолка нет, но дверь не запираем (AR).
  try {
    const key = `course:upload:${companyId}:${new Date().toISOString().slice(0, 10)}`;
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, 60 * 60 * 24);
    if (count > DAILY_LESSON_UPLOADS) return NextResponse.json({ error: "daily_limit" }, { status: 429 });
  } catch {
    /* потолка нет — дверь открыта */
  }

  if (!req.body) return NextResponse.json({ error: "no_file" }, { status: 400 });

  await mkdir(COURSE_MEDIA_ROOT, { recursive: true }).catch(() => {});
  const name = newLessonFileName();
  const path = lessonFilePath(name);
  if (!path) return NextResponse.json({ error: "bad_path" }, { status: 500 });

  let bytes = 0;
  let head: Buffer | null = null;
  let tooBig = false;
  const sink = createWriteStream(path);
  try {
    const source = Readable.fromWeb(req.body as Parameters<typeof Readable.fromWeb>[0]);
    await pipeline(
      (async function* () {
        for await (const chunk of source) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as ArrayBufferLike);
          if (!head) head = buf.subarray(0, Math.min(16, buf.length));
          else if (head.length < 16) head = Buffer.concat([head, buf.subarray(0, 16 - head.length)]);
          bytes += buf.length;
          if (bytes > MAX_LESSON_BYTES) {
            tooBig = true;
            // Обрываем, не дочитывая: предел есть предел, а диск не бездонный.
            break;
          }
          yield buf;
        }
      })(),
      sink,
    );
  } catch {
    await unlink(path).catch(() => {});
    return NextResponse.json({ error: "write_failed" }, { status: 500 });
  }

  if (tooBig) {
    await unlink(path).catch(() => {});
    return NextResponse.json({ error: "too_large" }, { status: 413 });
  }
  if (!head || !isMp4Head(head)) {
    await unlink(path).catch(() => {});
    return NextResponse.json({ error: "bad_type" }, { status: 400 });
  }

  // Прежний файл этого урока уходит: показывается всё равно один (приём аватара BT).
  const prev = lesson.videoPath ? lessonFilePath(lesson.videoPath) : null;
  await prisma.courseLesson.update({ where: { id: lesson.id }, data: { videoPath: name } });
  await registerMediaAsset({
    path: `/course-media/${name}`,
    kind: "VIDEO",
    surface: "COURSE",
    userId,
    companyId,
    bytes,
  });
  if (prev && prev !== path) await unlink(prev).catch(() => {});

  // Весть «появился новый урок» уходит, когда урок **стал смотрибельным**, а не когда
  // завели строку без файла: иначе человек пришёл бы на пустое место.
  if (!lesson.notifiedAt) void notifyNewLesson(lesson.id);

  return NextResponse.json({ ok: true, bytes });
}
