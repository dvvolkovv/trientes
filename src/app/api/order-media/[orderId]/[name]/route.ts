import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { isSafeAttachmentName } from "@/lib/orders/media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROOT = process.env.ORDER_MEDIA_ROOT ?? join(process.cwd(), ".private-uploads", "orders");

const MIME: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
};

/**
 * Приватная отдача снимков заказа (слайс DE): nginx этого пути не знает, файл
 * проходит через проверку «одна из двух сторон заказа». Третьей стороны у заказа
 * нет — ни у предприятия исполнителя, ни у сотрудника платформы здесь двери не
 * появилось (досье и разбор спора — не этот слайс).
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ orderId: string; name: string }> },
) {
  const { orderId, name } = await params;
  // Имя придумываем мы (24 hex + расширение) — это и единственная защита пути
  // склейки.
  if (!isSafeAttachmentName(name)) return NextResponse.json({ error: "bad_name" }, { status: 400 });

  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const order = await prisma.serviceOrder.findUnique({
    where: { id: orderId },
    select: { specialistUserId: true, customerUserId: true },
  });
  if (!order) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (order.specialistUserId !== userId && order.customerUserId !== userId) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const bytes = await readFile(join(ROOT, orderId, name)).catch(() => null);
  if (!bytes) return NextResponse.json({ error: "gone" }, { status: 404 });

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
