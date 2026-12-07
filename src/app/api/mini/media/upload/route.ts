import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { redis } from "@/lib/redis";
import { MINI_PHOTO_BYTES, MINI_VIDEO_BYTES } from "@/lib/mini/rules";
import { registerMediaAsset } from "@/lib/media/consent";
import { rightsConfirmed } from "@/lib/media/rights";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Фото и видео мини-паспорта (слайс DN).
 *
 * Корень тот же, что у медиа паспорта: новый корень загрузок — это каталог, который надо
 * воссоздавать при переносе машины (их уже семь), а кадр объявления по смыслу — тот же
 * элемент медиа (дословно решение DM о фото отзывов). Имя придумываем мы, и это
 * единственная защита пути склейки; тип читается **по первым байтам** (правило BB), `svg`
 * в список не входит — это исполняемая разметка.
 *
 * Дверь открывает вход, а не строка объявления: по ТЗ 20.1 первый шаг мастера —
 * «сфотографировать», то есть кадры приходят **раньше** самой записи. Поэтому потолок
 * суточный и считается в Redis; нет Redis — потолка нет, но дверь не запираем (правило
 * капчи AR).
 */
const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");

/** Сколько файлов в сутки на человека: пять объявлений по пять кадров плюс запас. */
const DAILY_FILES = 40;

function sniffImage(bytes: Buffer): string | null {
  if (
    bytes.length > 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return "png";
  }
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (
    bytes.length > 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

/** Видео опознаётся по `ftyp` — заявленный тип потом не проверяет никто (правило BB). */
function sniffVideo(bytes: Buffer): string | null {
  if (bytes.length > 12 && bytes.subarray(4, 8).toString("ascii") === "ftyp") return "mp4";
  return null;
}

async function overDailyLimit(userId: string): Promise<boolean> {
  try {
    const day = new Date().toISOString().slice(0, 10);
    const key = `mini:upload:${userId}:${day}`;
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, 60 * 60 * 24);
    return count > DAILY_FILES;
  } catch {
    return false;
  }
}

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

  // Объявление называть не обязательно (кадры приходят до записи), но если назвали —
  // оно должно быть своим: чужое читается как несуществующее.
  const miniId = String(form.get("miniId") ?? "");
  if (miniId) {
    const row = await prisma.miniPassport.findUnique({
      where: { id: miniId },
      select: { authorUserId: true },
    });
    if (!row || row.authorUserId !== userId) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
  }

  const kind = String(form.get("kind") ?? "photo");
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "no_file" }, { status: 400 });

  const bytes = Buffer.from(await file.arrayBuffer());
  const limit = kind === "video" ? MINI_VIDEO_BYTES : MINI_PHOTO_BYTES;
  if (bytes.length > limit) return NextResponse.json({ error: "too_large" }, { status: 400 });

  const ext = kind === "video" ? sniffVideo(bytes) : sniffImage(bytes);
  if (!ext) return NextResponse.json({ error: "bad_type" }, { status: 400 });

  if (await overDailyLimit(userId)) {
    return NextResponse.json({ error: "daily_limit" }, { status: 429 });
  }

  const name = `mp-${randomBytes(12).toString("hex")}.${ext}`;
  await mkdir(ROOT, { recursive: true });
  await writeFile(join(ROOT, name), bytes);
  const url = `/uploads/products/${name}`;
  await registerMediaAsset({
    path: url,
    kind: kind === "video" ? "VIDEO" : "PHOTO",
    surface: "MINI",
    userId,
    bytes: bytes.length,
  });
  return NextResponse.json({ url });
}
