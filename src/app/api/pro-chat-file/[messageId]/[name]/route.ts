import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { isSafeChatMediaName, parseProAttachments } from "@/lib/specialists/chat-media";
import { proChatFilePath } from "@/lib/specialists/chat-media-root";
import { sideOf } from "@/lib/specialists/messages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Вложение переписки (слайс FP). Отдаёт **Node с проверкой**, а не nginx: это снимок
 * чужой квартиры и чужой голос, и пересланная ссылка иначе была бы открыта навсегда
 * (приём вложений AO, накладных BI и снимков заказа DE).
 *
 * Читает только сторона нитки: третьей стороны у неё нет по построению (правило BQ), и
 * чужому мы отвечаем 404, а не «нет права» — знать, что этот файл существует, ему
 * незачем (правило DH о чужом черновике).
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ messageId: string; name: string }> },
) {
  const { messageId, name } = await params;
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });
  // Имя придумываем мы (24 hex + расширение) — проверка формы стоит до любого чтения.
  if (!isSafeChatMediaName(name)) return NextResponse.json({ error: "bad_name" }, { status: 400 });

  const message = await prisma.specialistMessage.findUnique({
    where: { id: messageId },
    select: {
      threadId: true,
      deletedAt: true,
      attachments: true,
      thread: { select: { specialistUserId: true, customerUserId: true } },
    },
  });
  if (!message) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!sideOf(message.thread, userId)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  // Отозванное сообщение вложений не отдаёт: отзыв и значит «я этого не говорил».
  if (message.deletedAt) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const media = parseProAttachments(message.attachments).find((m) => m.name === name);
  if (!media) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const bytes = await readFile(proChatFilePath(message.threadId, name)).catch(() => null);
  if (!bytes) return NextResponse.json({ error: "gone" }, { status: 404 });

  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "content-type": media.mime,
      "content-length": String(bytes.length),
      // Приватный файл не кэшируется посредниками: он отдан по проверке, а не по адресу.
      "cache-control": "private, max-age=0, no-store",
      "content-disposition": `inline; filename="${encodeURIComponent(media.filename)}"`,
    },
  });
}
