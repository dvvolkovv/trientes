import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { MAX_DOC_BYTES, MAX_PHOTO_BYTES, MAX_VIDEO_BYTES, isMp4 } from "@/lib/products/rules";
import { MAX_AUDIO_BYTES } from "@/lib/products/audio";
import { imageSize } from "@/lib/image-size";
import { registerMediaAsset } from "@/lib/media/consent";
import { rightsConfirmed } from "@/lib/media/rights";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Загрузка медиа паспорта товара. Файлы лежат в `/var/www/trientes-uploads/products` и
 * отдаются nginx: записанное в `public/` после сборки отдаётся как 404 (эта болезнь уже
 * съедала логотипы карточек и фото точек).
 *
 * Имя файла придумываем мы (16 hex + расширение) — это и единственная защита пути
 * склейки. Расширение берётся из белого списка, а не из имени загружающего.
 */
const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");

const IMAGE: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

/**
 * Звук своей записи (слайс DL): заявленный тип содержимым не проверяем — контейнеров
 * много, а играет его сам браузер. То же решение, что у озвучки рекламы (BZ).
 */
const AUDIO: Record<string, string> = {
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/ogg": "ogg",
};

type Slot = "photo" | "video" | "document" | "audio";

export async function POST(req: Request) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "bad_form" }, { status: 400 });


  // Согласие на права (ТЗ ядра 12.7, слайс EK). Нет флага — дверь закрыта: забытый вызов
  // должен падать, а не грузить молча (правило BE).
  if (!rightsConfirmed(form.get("rights"))) {
    return NextResponse.json({ error: "rights_required" }, { status: 400 });
  }

  const companyId = String(form.get("companyId") ?? "");
  if (!companyId) return NextResponse.json({ error: "company_required" }, { status: 400 });
  const slot = String(form.get("slot") ?? "photo") as Slot;
  if (slot !== "photo" && slot !== "video" && slot !== "document" && slot !== "audio") {
    return NextResponse.json({ error: "bad_slot" }, { status: 400 });
  }

  // Та же калитка, что у правки паспорта: залистованное предприятие и роль не VIEWER.
  const [company, member] = await Promise.all([
    prisma.company.findUnique({
      where: { id: companyId },
      select: { status: true, suspendedAt: true, deletedAt: true },
    }),
    prisma.companyMember.findUnique({
      where: { companyId_userId: { companyId, userId } },
      select: { role: true },
    }),
  ]);
  if (!company || company.status !== "APPROVED" || company.suspendedAt || company.deletedAt) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  if (member?.role !== "OWNER" && member?.role !== "EDITOR") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "no_file" }, { status: 400 });

  const bytes = Buffer.from(await file.arrayBuffer());
  let ext: string | null = null;

  if (slot === "photo") {
    if (bytes.length > MAX_PHOTO_BYTES) return NextResponse.json({ error: "too_large" }, { status: 400 });
    ext = IMAGE[file.type] ?? null;
  } else if (slot === "video") {
    // Длительность не проверяем: `ffprobe` на сервере нет, и выдумывать проверку,
    // которой не делаем, нельзя. Предел честно в байтах.
    if (bytes.length > MAX_VIDEO_BYTES) return NextResponse.json({ error: "too_large" }, { status: 400 });
    // Содержимое, а не заявленный тип: файл потом отдаёт nginx.
    if (!isMp4(bytes.subarray(0, 16))) return NextResponse.json({ error: "bad_type" }, { status: 400 });
    ext = "mp4";
  } else if (slot === "audio") {
    // Длительность не проверяем — `ffprobe` на машине нет (правило BB); предел в байтах.
    if (bytes.length > MAX_AUDIO_BYTES) return NextResponse.json({ error: "too_large" }, { status: 400 });
    ext = AUDIO[file.type] ?? null;
  } else {
    if (bytes.length > MAX_DOC_BYTES) return NextResponse.json({ error: "too_large" }, { status: 400 });
    // svg в белый список не входит: это исполняемая разметка.
    ext = file.type === "application/pdf" ? "pdf" : (IMAGE[file.type] ?? null);
    if (ext === "pdf" && bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
      return NextResponse.json({ error: "bad_type" }, { status: 400 });
    }
  }

  if (!ext) return NextResponse.json({ error: "bad_type" }, { status: 400 });

  const id = randomBytes(16).toString("hex");
  const dir = join(ROOT, companyId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${id}.${ext}`), bytes);

  const url = `/uploads/products/${companyId}/${id}.${ext}`;
  await registerMediaAsset({
    path: url,
    kind: slot === "video" ? "VIDEO" : slot === "audio" ? "AUDIO" : slot === "document" ? "DOCUMENT" : "PHOTO",
    surface: "PRODUCT",
    userId,
    companyId,
    bytes: bytes.length,
  });

  // Размеры снимка (слайс FV): кадр галереи принимает форму фотографии, и форма
  // обязана быть известна серверу — иначе первый рендер рисует её не в своём окне и
  // прыгает после загрузки. Не разобрали — поля просто нет (правило BD).
  const dims = slot === "photo" ? imageSize(bytes) : null;

  return NextResponse.json({
    ok: true,
    url,
    size: bytes.length,
    filename: file.name,
    ...(dims ?? {}),
  });
}
