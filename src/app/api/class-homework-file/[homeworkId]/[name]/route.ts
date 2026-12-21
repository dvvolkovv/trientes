import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getViewerCompanyById, canEditSection } from "@/lib/business";
import { slotManagedBy } from "@/lib/classes/rules";
import { isSafeHomeworkFileName, parseHomeworkPhotos } from "@/lib/classes/homework";
import { homeworkFilePath } from "@/lib/classes/homework-root";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Фото домашнего задания (слайс HS). Отдаёт **Node с проверкой**, а не nginx: это
 * материалы занятия, и пересланная ссылка иначе была бы открыта навсегда (приём AO, DE, FP).
 *
 * Читают двое: ученик, которому задание задано, и студия этого занятия — тот же гейт
 * `slotManagedBy`, что у отметки прихода и рабочего листа (правило BF). Чужому отвечаем
 * 404, а не «нет права»: знать, что этот файл существует, ему незачем (правило DH).
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ homeworkId: string; name: string }> },
) {
  const { homeworkId, name } = await params;
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });
  // Имя придумываем мы (24 hex + расширение) — проверка формы стоит до любого чтения.
  if (!isSafeHomeworkFileName(name)) return NextResponse.json({ error: "bad_name" }, { status: 400 });

  const homework = await prisma.classHomework.findUnique({
    where: { id: homeworkId },
    select: {
      id: true,
      companyId: true,
      attachments: true,
      slot: {
        select: { id: true, companyId: true, instructorUserId: true, point: { select: { id: true } } },
      },
      tasks: { where: { studentUserId: userId }, select: { id: true } },
    },
  });
  if (!homework) return NextResponse.json({ error: "not_found" }, { status: 404 });

  let allowed = homework.tasks.length > 0;
  if (!allowed) {
    const { company, permissions } = await getViewerCompanyById(homework.companyId);
    const canEdit = company ? canEditSection(permissions, "classes") : false;
    allowed = Boolean(company) && slotManagedBy(homework.slot, { userId, canEdit });
  }
  if (!allowed) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const photo = parseHomeworkPhotos(homework.attachments).find((p) => p.name === name);
  if (!photo) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const bytes = await readFile(homeworkFilePath(homework.id, name)).catch(() => null);
  if (!bytes) return NextResponse.json({ error: "gone" }, { status: 404 });

  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "content-type": photo.mime,
      "content-length": String(bytes.length),
      // Приватный файл не кэшируется посредниками: он отдан по проверке, а не по адресу.
      "cache-control": "private, max-age=0, no-store",
      "content-disposition": `inline; filename="${encodeURIComponent(photo.filename)}"`,
    },
  });
}
