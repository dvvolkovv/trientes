import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { dossierRoot, isSafeAttachmentName } from "@/lib/specialists/dossier-files";
import { docVisibleTo } from "@/lib/specialists/dossier";
import { readAccessRow, recordDossierView } from "@/lib/specialists/dossier-read";
import { getViewerCompanyById } from "@/lib/business";
import { can } from "@/lib/company-team/permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIME: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
};

/**
 * Приватная отдача бумаги досье (слайс DF).
 *
 * Доступ читается из базы **на каждом запросе** — правило AS: отозванный доступ
 * действует тем же сеансом, а не после перезахода. Проверка та же, что на
 * экране: экран без проверки в двери не защита, маршрут вызывается прямым
 * запросом (дыра, найденная в своём же коде в BA).
 *
 * Предприятие называет сам запрашивающий (`?company=`), а не мы догадкой «любое
 * его предприятие»: человек бывает в двух предприятиях, и одному досье открыто,
 * другому нет — молчаливый выбор первого открыл бы бумагу не тому.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ docId: string; name: string }> },
) {
  const { docId, name } = await params;
  // Имя придумываем мы (24 hex + расширение) — это и единственная защита пути
  // склейки (приём вложений AO).
  if (!isSafeAttachmentName(name)) return NextResponse.json({ error: "bad_name" }, { status: 400 });

  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const doc = await prisma.specialistDocument.findUnique({
    where: { id: docId },
    select: { id: true, userId: true, fileName: true },
  });
  if (!doc || !doc.fileName || doc.fileName !== name) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  let logAccessId: string | null = null;
  if (doc.userId !== userId) {
    const companyId = new URL(req.url).searchParams.get("company") ?? "";
    if (!companyId) return NextResponse.json({ error: "forbidden" }, { status: 403 });
    const { company, permissions } = await getViewerCompanyById(companyId);
    if (!company || !can(permissions, "hiring", "VIEW")) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const access = await readAccessRow(companyId, doc.userId);
    if (!docVisibleTo(access, doc.id)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
    logAccessId = access!.id;
  }

  const bytes = await readFile(join(dossierRoot(), doc.userId, name)).catch(() => null);
  if (!bytes) return NextResponse.json({ error: "gone" }, { status: 404 });

  // Журнал «кто и когда смотрел» — требование ТЗ. Свой просмотр не пишем: это
  // журнал о чужих глазах, и хозяин в нём был бы шумом.
  if (logAccessId) await recordDossierView(logAccessId, userId, doc.id);

  const ext = name.split(".").pop() ?? "";
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "content-type": MIME[ext] ?? "application/octet-stream",
      "content-disposition": "inline",
      // Приватный файл не должен оседать в общих кэшах.
      "cache-control": "private, no-store",
    },
  });
}
