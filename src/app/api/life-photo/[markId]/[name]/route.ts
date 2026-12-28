import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { isSafeAttachmentName, lifeRoot } from "@/lib/life/files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };

/**
 * Фото отметки «Моей жизни» — **только хозяину**: второй стороны у летописи нет, а ссылка
 * поездки (JL) фото не несёт. Чужое и несуществующее отвечают одинаково (правило DH).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ markId: string; name: string }> }) {
  const { markId, name } = await params;
  if (!isSafeAttachmentName(name)) return NextResponse.json({ error: "bad_name" }, { status: 400 });
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const row = await prisma.lifeMark.findUnique({ where: { id: markId }, select: { userId: true, photoName: true } });
  if (!row || row.userId !== userId || row.photoName !== name) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  try {
    const bytes = await readFile(join(lifeRoot(), userId, name));
    return new NextResponse(new Uint8Array(bytes), {
      headers: { "content-type": MIME[name.split(".").pop() ?? ""] ?? "application/octet-stream", "cache-control": "private, no-store" },
    });
  } catch {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
}
