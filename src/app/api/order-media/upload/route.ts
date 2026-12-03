import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { extForMime, isOrderMediaKind, parseOrderMedia, type OrderMedia } from "@/lib/orders/media";
import { canAct, ORDER_MEDIA_MAX_BYTES, ORDER_MEDIA_PER_DOC, type OrderSide, type OrderStatus } from "@/lib/orders/rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Снимки дефектовки, акта и отзыва (слайс DE). Корень приватный: это снимки чужой
 * квартиры, а не логотип — публичный `/uploads/` отдаётся nginx вообще без
 * проверки (приём вложений AO и накладных BI).
 *
 * **При переносе на другую машину каталог надо воссоздать**, как `trientes-uploads`.
 *
 * Снимок приписывается документу сразу, а не по кнопке «сохранить»: форму на
 * стояке у трубы заполняют частями, и потерять уже сделанное фото хуже, чем
 * показать его до сохранения заметок.
 */
const ROOT = process.env.ORDER_MEDIA_ROOT ?? join(process.cwd(), ".private-uploads", "orders");

const COLUMN = {
  survey: "surveyMedia",
  act: "actMedia",
  review: "reviewMedia",
} as const;

const ACTION = { survey: "survey", act: "act", review: "rate" } as const;

export async function POST(req: Request) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "bad_form" }, { status: 400 });

  const orderId = String(form.get("orderId") ?? "");
  const kind = String(form.get("kind") ?? "");
  if (!orderId || !isOrderMediaKind(kind)) return NextResponse.json({ error: "bad_kind" }, { status: 400 });

  const order = await prisma.serviceOrder.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      status: true,
      specialistUserId: true,
      customerUserId: true,
      surveyAt: true,
      ratedAt: true,
      surveyMedia: true,
      actMedia: true,
      reviewMedia: true,
      quotes: { where: { signedAt: { not: null } }, select: { id: true } },
    },
  });
  if (!order) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const side: OrderSide | null =
    order.specialistUserId === userId ? "SPECIALIST" : order.customerUserId === userId ? "CUSTOMER" : null;
  if (!side) return NextResponse.json({ error: "not_found" }, { status: 404 });

  // Та же калитка, что у самого шага: экран без проверки в двери не защита —
  // маршрут вызывается прямым запросом (дыра, найденная в своём же коде в BA).
  const allowed = canAct(order.status as OrderStatus, ACTION[kind], side, {
    hasSurvey: order.surveyAt !== null,
    hasSignedQuote: order.quotes.length > 0,
    rated: order.ratedAt !== null,
  });
  if (!allowed) return NextResponse.json({ error: "not_allowed" }, { status: 403 });

  const files = form.getAll("file").filter((f): f is File => f instanceof File);
  if (files.length === 0) return NextResponse.json({ error: "no_file" }, { status: 400 });

  const column = COLUMN[kind];
  const existing = parseOrderMedia(
    kind === "survey" ? order.surveyMedia : kind === "act" ? order.actMedia : order.reviewMedia,
  );
  // Пачка, не влезающая в потолок, отвергается **до** загрузки: принять половину
  // и промолчать о второй — молчаливая потеря снимков (находка живого прогона CE).
  if (existing.length + files.length > ORDER_MEDIA_PER_DOC) {
    return NextResponse.json({ error: "too_many" }, { status: 400 });
  }

  const added: OrderMedia[] = [];
  for (const file of files) {
    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.length > ORDER_MEDIA_MAX_BYTES) return NextResponse.json({ error: "too_large" }, { status: 400 });
    // Тип читается по заявленному MIME из того же белого списка, что вложения AO;
    // `svg` в него не входит — это исполняемая разметка.
    const ext = extForMime(file.type);
    if (!ext) return NextResponse.json({ error: "bad_type" }, { status: 400 });
    const name = `${randomBytes(12).toString("hex")}.${ext}`;
    await mkdir(join(ROOT, order.id), { recursive: true });
    await writeFile(join(ROOT, order.id, name), bytes);
    added.push({
      name,
      filename: file.name || name,
      size: bytes.length,
      mime: file.type,
      at: new Date().toISOString(),
    });
  }

  await prisma.serviceOrder.update({
    where: { id: order.id },
    data: { [column]: [...existing, ...added] },
  });

  return NextResponse.json({ ok: true, media: [...existing, ...added] });
}
