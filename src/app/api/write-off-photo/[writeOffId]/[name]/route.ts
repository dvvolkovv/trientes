import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { canSee, editorCompany } from "@/lib/products/editor-company";
import { pointScopeAllows } from "@/lib/company-team/permissions";
import { isSafeAttachmentName, writeOffRoot } from "@/lib/warehouse/write-off-files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };

/**
 * Фото акта списания — тому, кто видит склады предприятия и место акта в своём участке:
 * то же правило, что открывает страницу акта. Чужое и несуществующее отвечают одинаково
 * (правило DH).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ writeOffId: string; name: string }> }) {
  const { writeOffId, name } = await params;
  if (!isSafeAttachmentName(name)) return NextResponse.json({ error: "bad_name" }, { status: 400 });
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const row = await prisma.stockWriteOff.findUnique({
    where: { id: writeOffId },
    select: { companyId: true, photos: true, warehouse: { select: { pointId: true } } },
  });
  const notFound = () => NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!row || !(row.photos ?? []).includes(name)) return notFound();
  const gate = await editorCompany(row.companyId, userId);
  if (!canSee(gate, "warehouses") || !pointScopeAllows(gate!.pointScope, row.warehouse?.pointId ?? null)) {
    return notFound();
  }
  try {
    const bytes = await readFile(join(writeOffRoot(), row.companyId, name));
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "content-type": MIME[name.split(".").pop() ?? ""] ?? "application/octet-stream",
        "cache-control": "private, no-store",
      },
    });
  } catch {
    return notFound();
  }
}
