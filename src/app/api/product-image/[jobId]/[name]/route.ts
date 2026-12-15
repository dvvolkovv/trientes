import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { auth } from "@/auth";
import { canSeeDraftJob, draftDir } from "@/lib/products/image-jobs";
import { isDraftName } from "@/lib/products/image-rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
};

/**
 * Приватная отдача черновика картинки (слайс GL).
 *
 * Черновик лежит **вне** каталога, который отдаёт nginx (решение владельца): пока
 * продавец не нажал «Добавить» или «Заменить», картинки на витрине нет, и ссылка на неё
 * не должна работать у постороннего. Публичным файл делает только маршрут сохранения.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ jobId: string; name: string }> },
) {
  const { jobId, name } = await params;
  // Имя придумываем мы (32 hex + расширение) — это и единственная защита пути склейки.
  if (!isDraftName(name)) return NextResponse.json({ error: "bad_name" }, { status: 400 });

  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const job = await canSeeDraftJob(jobId, userId);
  if (!job || job.resultName !== name) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const bytes = await readFile(join(draftDir(jobId), name)).catch(() => null);
  if (!bytes) return NextResponse.json({ error: "gone" }, { status: 404 });

  const ext = name.slice(name.lastIndexOf(".") + 1);
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "content-type": MIME[ext] ?? "application/octet-stream",
      "content-disposition": "inline",
      // Приватный файл не должен оседать в общих кэшах.
      "cache-control": "private, no-store",
    },
  });
}
