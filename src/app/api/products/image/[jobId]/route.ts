import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { canSeeDraftJob, draftUrl, imageUsage } from "@/lib/products/image-jobs";
import { jobStuck } from "@/lib/products/image-rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Состояние задания (слайс GL): экран опрашивает его раз в две секунды, пока идёт
 * работа. Повисшее задание отдаётся как сорвавшееся — веб перезапускается при каждой
 * выкладке, и строка в `RUNNING` навсегда держала бы слот суток молча.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const allowed = await canSeeDraftJob(jobId, userId);
  if (!allowed) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const job = await prisma.productImageJob.findUnique({
    where: { id: jobId },
    select: {
      id: true,
      companyId: true,
      status: true,
      action: true,
      note: true,
      changesProduct: true,
      verdict: true,
      issues: true,
      resultName: true,
      width: true,
      height: true,
      chainRootUrl: true,
      sourceUrl: true,
      failReason: true,
      savedUrl: true,
      createdAt: true,
    },
  });
  if (!job) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const stuck = jobStuck(job.status, job.createdAt);
  const usage = await imageUsage(job.companyId);

  return NextResponse.json({
    jobId: job.id,
    status: stuck ? "FAILED" : job.status,
    action: job.action,
    note: job.note,
    changesProduct: job.changesProduct,
    verdict: job.verdict,
    issues: Array.isArray(job.issues) ? job.issues : [],
    resultUrl: job.resultName ? draftUrl(job.id, job.resultName) : null,
    width: job.width,
    height: job.height,
    sourceUrl: job.chainRootUrl ?? job.sourceUrl,
    failReason: stuck ? "stuck" : job.failReason,
    savedUrl: job.savedUrl,
    remainingToday: usage.remainingToday,
  });
}
