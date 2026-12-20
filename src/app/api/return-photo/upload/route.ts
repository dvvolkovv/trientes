import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { RETURN_PHOTO_BYTES, photoExt, returnMediaRoot, returnPhotoUrl } from "@/lib/returns/files";
import { RETURN_PHOTOS_MAX } from "@/lib/returns/rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Фото к заявке на возврат (слайс HN, ТЗ: «фото или видео»).
 *
 * Дверь открывает **факт покупки**: грузит покупатель своего же чека. Файл приватный —
 * фото брака относится к покупке и видно двоим, а не каталогу (решение слайса). Тип
 * читается по первым байтам (правило BB), `svg` в список не входит.
 *
 * Кадры приходят **раньше заявки**, поэтому ключ каталога — чек, а не заявка: иначе
 * пришлось бы заводить черновик заявки и собирать сирот после каждой закрытой вкладки.
 */
export async function POST(req: Request) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "bad_form" }, { status: 400 });

  const saleId = String(form.get("saleId") ?? "");
  if (!saleId) return NextResponse.json({ error: "sale_required" }, { status: 400 });

  const sale = await prisma.sale.findFirst({
    where: { id: saleId, buyerUserId: userId },
    select: { id: true, returnRequest: { select: { decision: true, disputeOutcome: true } } },
  });
  if (!sale) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  // Решённая заявка фото не принимает: доказательство после решения ничего не меняет, а
  // тихо дописывать его в чужой документ нельзя (правило CC о правке ушедшего на проверку).
  if (sale.returnRequest?.decision || sale.returnRequest?.disputeOutcome) {
    return NextResponse.json({ error: "closed" }, { status: 409 });
  }

  const files = form.getAll("file").filter((f): f is File => f instanceof File);
  if (files.length === 0) return NextResponse.json({ error: "no_file" }, { status: 400 });
  if (files.length > RETURN_PHOTOS_MAX) return NextResponse.json({ error: "too_many" }, { status: 400 });

  const dir = join(returnMediaRoot(), sale.id);
  await mkdir(dir, { recursive: true });
  // Потолок считается по самому каталогу, а не по присланному списку: иначе кадры можно
  // было бы досылать по одному без конца, и предел «четыре фото» ничего не держал бы.
  // Своего счётчика в Redis тут не нужно — файлы и есть счёт (приём BC «счёт до работы»).
  const already = (await readdir(dir).catch(() => [])).length;
  if (already + files.length > RETURN_PHOTOS_MAX) {
    return NextResponse.json({ error: "too_many" }, { status: 400 });
  }
  const urls: string[] = [];
  for (const file of files) {
    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.length > RETURN_PHOTO_BYTES) return NextResponse.json({ error: "too_large" }, { status: 400 });
    const ext = photoExt(bytes);
    if (!ext) return NextResponse.json({ error: "bad_type" }, { status: 400 });
    // Имя — ровно то, что принимает общий охранник `isSafeAttachmentName` (24 hex плюс
    // расширение): приставки вроде `rv-` нужны там, где корень общий с чужими кадрами
    // (DM, DN), а здесь корень наш, и своя схема имени означала бы свой охранник.
    const name = `${randomBytes(12).toString("hex")}.${ext}`;
    await writeFile(join(dir, name), bytes);
    urls.push(returnPhotoUrl(sale.id, name));
  }
  return NextResponse.json({ urls });
}
