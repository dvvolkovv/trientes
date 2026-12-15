import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { logCompanyAction } from "@/lib/company-team/journal";
import { registerMediaAsset } from "@/lib/media/consent";
import { rightsConfirmed } from "@/lib/media/rights";
import { imageSize } from "@/lib/image-size";
import { avatarExtension } from "@/lib/avatar";
import { MAX_PHOTO_BYTES } from "@/lib/products/rules";
import { canSeeDraftJob, draftDir, productMediaRoot } from "@/lib/products/image-jobs";
import { isDraftName } from "@/lib/products/image-rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Сохранить черновик как кадр паспорта (слайс GL).
 *
 * Это **дверь загрузки**, значит на ней стоит то же, что у пяти прежних (EK): согласие
 * на права и запись файла в реестр согласий. Решение владельца дословно: «при сохранении
 * та же галочка прав, что у загрузки».
 *
 * Сам кадр в `Product.photos` кладёт форма — как и у обычной загрузки; маршрут только
 * делает файл публичным и запоминает адрес. По этому адресу сервер потом ставит флаг
 * «ИИ» (`markAiPhotos`): клиент снять его не может.
 */
export async function POST(req: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { rights?: unknown } | null;
  if (!rightsConfirmed(body?.rights)) {
    return NextResponse.json({ error: "rights_required" }, { status: 400 });
  }

  const allowed = await canSeeDraftJob(jobId, userId);
  if (!allowed) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const job = await prisma.productImageJob.findUnique({
    where: { id: jobId },
    select: { id: true, companyId: true, status: true, resultName: true, savedUrl: true },
  });
  if (!job || job.status !== "DONE" || !isDraftName(job.resultName)) {
    return NextResponse.json({ error: "not_ready" }, { status: 409 });
  }
  // Сохранили раньше — отдаём тот же адрес: второй файл был бы вторым кадром из одного
  // черновика, а нажатие человек мог повторить дважды.
  if (job.savedUrl) return NextResponse.json({ ok: true, url: job.savedUrl });

  const bytes = await readFile(join(draftDir(job.id), job.resultName)).catch(() => null);
  if (!bytes) return NextResponse.json({ error: "gone" }, { status: 404 });
  if (bytes.length > MAX_PHOTO_BYTES) return NextResponse.json({ error: "too_large" }, { status: 400 });

  // Тип — по первым байтам, как у всех наших дверей: файл потом отдаёт nginx по
  // расширению, которое придумали мы (правило BB).
  const ext = avatarExtension(bytes.subarray(0, 16));
  if (!ext) return NextResponse.json({ error: "bad_type" }, { status: 400 });

  const id = randomBytes(16).toString("hex");
  const dir = join(productMediaRoot(), job.companyId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${id}.${ext}`), bytes);

  const url = `/uploads/products/${job.companyId}/${id}.${ext}`;
  await registerMediaAsset({
    path: url,
    kind: "PHOTO",
    surface: "PRODUCT",
    userId,
    companyId: job.companyId,
    bytes: bytes.length,
  });

  await prisma.productImageJob.update({
    where: { id: job.id },
    data: { savedUrl: url, savedAt: new Date() },
  });

  await logCompanyAction({
    companyId: job.companyId,
    actorUserId: userId,
    action: "PRODUCT_IMAGE_SAVED",
    subject: url.slice(url.lastIndexOf("/") + 1),
  });

  const dims = imageSize(bytes);
  return NextResponse.json({ ok: true, url, ...(dims ?? {}) });
}
