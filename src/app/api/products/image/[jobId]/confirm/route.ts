import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { canSeeDraftJob } from "@/lib/products/image-jobs";
import { runImageJob } from "@/lib/products/image-run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * «Всё равно сделать» (слайс GL): шаг разбора сказал, что правка меняет **сам товар**, и
 * дальше решает человек (решение владельца: предупреждение, а не запрет).
 *
 * Промпт уже разобран и сохранён — второй разбор стоил бы второго вызова и мог бы
 * вернуть другой промпт, то есть человек подтвердил бы не то, что прочитал (дословно
 * разбор CC о подменённом ролике). Гонку двух нажатий снимает условный `updateMany`.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const allowed = await canSeeDraftJob(jobId, userId);
  if (!allowed) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const taken = await prisma.productImageJob.updateMany({
    where: { id: jobId, status: "NEEDS_CONFIRM", confirmedAt: null },
    data: { confirmedAt: new Date() },
  });
  if (taken.count === 0) return NextResponse.json({ error: "not_waiting" }, { status: 409 });

  void runImageJob(jobId);
  return NextResponse.json({ ok: true });
}
