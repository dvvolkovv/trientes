import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { isSafeAttachmentName, returnMediaRoot } from "@/lib/returns/files";
import { editorCompany } from "@/lib/products/editor-company";
import { saleRightsFor } from "@/lib/sales/rules";
import { hasQueueAccess } from "@/lib/authz/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };

/**
 * Фото к заявке на возврат (слайс HN) — троим: покупателю этого чека, продавцу с правом
 * `sales` и сотруднику платформы с правом на очередь `disputes` (он обязан посмотреть
 * доказательства — это пункт его листа проверок). Проверка в двери, а не на экране:
 * маршрут вызывается прямым запросом (дыра BA).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ saleId: string; name: string }> }) {
  const { saleId, name } = await params;
  // Имя придумываем мы (24 hex + расширение) — это и единственная защита пути склейки.
  if (!isSafeAttachmentName(name)) return NextResponse.json({ error: "bad_name" }, { status: 400 });

  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const sale = await prisma.sale.findUnique({
    where: { id: saleId },
    select: { id: true, companyId: true, buyerUserId: true },
  });
  if (!sale) return NextResponse.json({ error: "not_found" }, { status: 404 });

  let allowed = sale.buyerUserId === userId;
  if (!allowed) {
    const gate = await editorCompany(sale.companyId, userId);
    allowed = saleRightsFor(gate).see;
  }
  if (!allowed) allowed = await hasQueueAccess("disputes", "VIEW");
  if (!allowed) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const ext = name.split(".").pop() ?? "";
  try {
    const bytes = await readFile(join(returnMediaRoot(), sale.id, name));
    return new NextResponse(new Uint8Array(bytes), {
      headers: { "content-type": MIME[ext] ?? "application/octet-stream", "cache-control": "private, no-store" },
    });
  } catch {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
}
