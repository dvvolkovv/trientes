import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { isSafeAttachmentName, selfEmployedRoot } from "@/lib/self-employed/files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };

/**
 * Фотография чека расхода (слайс HM) — **только хозяину**: это его личная финансовая
 * бумага, и второй стороны у неё нет вовсе (в отличие от вложения дела AO или накладной
 * BI). Проверка в двери, а не на экране: маршрут вызывается прямым запросом (дыра BA).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ expenseId: string; name: string }> }) {
  const { expenseId, name } = await params;
  // Имя придумываем мы (24 hex + расширение) — это и единственная защита пути склейки.
  if (!isSafeAttachmentName(name)) return NextResponse.json({ error: "bad_name" }, { status: 400 });

  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const row = await prisma.selfEmployedExpense.findUnique({
    where: { id: expenseId },
    select: { photoName: true, accountId: true, account: { select: { userId: true } } },
  });
  if (!row || !row.photoName || row.photoName !== name) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  if (row.account.userId !== userId) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const ext = name.split(".").pop() ?? "";
  try {
    const bytes = await readFile(join(selfEmployedRoot(), row.accountId, name));
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "content-type": MIME[ext] ?? "application/octet-stream",
        "cache-control": "private, no-store",
      },
    });
  } catch {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
}
