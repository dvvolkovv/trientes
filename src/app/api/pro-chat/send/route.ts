import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { redis } from "@/lib/redis";
import {
  PRO_ATTACH_DAILY,
  PRO_ATTACH_PER_MESSAGE,
  chatMediaLimit,
  parseProGeo,
  sniffChatMedia,
  type ProAttachment,
} from "@/lib/specialists/chat-media";
import { proChatRoot } from "@/lib/specialists/chat-media-root";
import { PRO_BODY_CHARS, sideOf } from "@/lib/specialists/messages";
import { postProReply } from "@/lib/specialists/post-reply";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Сообщение с вложениями (слайс FP): фото, документ, голосовое — и, если прислали,
 * точка на карте.
 *
 * Маршрут — **только транспорт**: он пишет файлы и зовёт то же ядро, что серверное
 * действие (`postProReply`), потому что у записи один автор (правило BI). Если ядро
 * отказало — блокировка собеседника, потолок сообщений, — **записанные файлы стираются**:
 * сирот на диске не оставляем.
 *
 * Тип читается **по первым байтам** (правило BB): файл потом отдаётся по расширению,
 * которое придумали мы, и доверять в этом браузеру нельзя. `svg` в списке нет вовсе.
 */
async function overDailyLimit(userId: string): Promise<boolean> {
  try {
    const day = new Date().toISOString().slice(0, 10);
    const key = `prochat:upload:${userId}:${day}`;
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, 60 * 60 * 24);
    return count > PRO_ATTACH_DAILY;
  } catch {
    // Нет Redis — потолка нет, но **дверь не запираем** (правило капчи AR): разговор
    // человека дороже нашего кэша.
    return false;
  }
}

export async function POST(req: Request) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "bad_form" }, { status: 400 });

  const threadId = String(form.get("threadId") ?? "");
  const body = String(form.get("body") ?? "").slice(0, PRO_BODY_CHARS + 1);
  const geo = parseProGeo(form.get("lat"), form.get("lon"), form.get("label"));

  // Чужая нитка читается как несуществующая: третьей стороны у неё нет (правило BQ).
  const thread = await prisma.specialistThread.findUnique({
    where: { id: threadId },
    select: { id: true, specialistUserId: true, customerUserId: true },
  });
  if (!thread || !sideOf(thread, userId)) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const files = form.getAll("file").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length === 0 && !geo && !body.trim()) {
    return NextResponse.json({ error: "empty" }, { status: 400 });
  }
  // Пачка, не влезающая в потолок, отвергается **до** загрузки: принять половину и
  // промолчать о второй — молчаливая потеря файлов (находка живого прогона CE).
  if (files.length > PRO_ATTACH_PER_MESSAGE) {
    return NextResponse.json({ error: "too_many" }, { status: 400 });
  }

  const dir = join(proChatRoot(), thread.id);
  const added: ProAttachment[] = [];
  const written: string[] = [];
  /** Отказ посреди пачки убирает за собой уже записанное: сирот не оставляем. */
  const bail = async (error: string, status: number) => {
    await Promise.all(written.map((n) => unlink(join(dir, n)).catch(() => undefined)));
    return NextResponse.json({ error }, { status });
  };
  try {
    for (const file of files) {
      const bytes = Buffer.from(await file.arrayBuffer());
      const sniffed = sniffChatMedia(bytes.subarray(0, 16));
      if (!sniffed) return await bail("bad_type", 400);
      if (bytes.length > chatMediaLimit(sniffed.kind)) return await bail("too_large", 400);
      if (await overDailyLimit(userId)) return await bail("daily_limit_files", 429);
      const name = `${randomBytes(12).toString("hex")}.${sniffed.ext}`;
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, name), bytes);
      written.push(name);
      added.push({
        name,
        filename: file.name || name,
        size: bytes.length,
        mime: sniffed.mime,
        kind: sniffed.kind,
        at: new Date().toISOString(),
      });
    }

    const res = await postProReply({ userId, threadId: thread.id, body, attachments: added, geo });
    if (!res.ok) return await bail(res.reason, 400);
    return NextResponse.json({ ok: true, messageId: res.messageId });
  } catch (error) {
    console.error("pro_chat_send_failed", thread.id, error);
    return await bail("failed", 500);
  }
}
