import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { purchasesOf, ripe } from "@/lib/reviews/eligibility";
import { REVIEW_PHOTO_BYTES } from "@/lib/reviews/rules";
import { registerMediaAsset } from "@/lib/media/consent";
import { rightsConfirmed } from "@/lib/media/rights";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Фото покупателя к отзыву (слайс DM, § 2.8).
 *
 * Корень тот же, что у медиа паспорта: новый корень загрузок — это каталог, который
 * надо воссоздавать при переносе машины (их уже семь), а фото отзыва по смыслу ТЗ 5.1 —
 * элемент блока «Медиа». Имя придумываем мы (приём BB), и это единственная защита пути
 * склейки; тип читается по первым байтам, `svg` в список не входит — это исполняемая
 * разметка.
 *
 * Маршрут свой, а не слот у медиа паспорта: тот спрашивает членство в предприятии, а
 * здесь загружает **покупатель**, и дверь ему открывает факт покупки.
 */
const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");

const IMAGE: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

/** Тип по первым байтам: заявленный `Content-Type` потом не проверяет никто. */
function sniff(bytes: Buffer): string | null {
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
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

  const productId = String(form.get("productId") ?? "");
  if (!productId) return NextResponse.json({ error: "product_required" }, { status: 400 });

  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: { id: true, publishedAt: true, suspendedAt: true, deletedAt: true },
  });
  if (!product || !product.publishedAt || product.suspendedAt || product.deletedAt) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  // Та же дверь, что у самого отзыва: фото прикладывает тот, кто вправе его написать.
  const facts = (await purchasesOf(userId, product.id)).filter((f) => ripe(f));
  if (facts.length === 0) return NextResponse.json({ error: "not_purchased" }, { status: 403 });

  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "no_file" }, { status: 400 });

  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.length > REVIEW_PHOTO_BYTES) return NextResponse.json({ error: "too_large" }, { status: 400 });
  const ext = sniff(bytes) ?? (IMAGE[file.type] && sniff(bytes) ? IMAGE[file.type] : null);
  if (!ext) return NextResponse.json({ error: "bad_type" }, { status: 400 });

  const name = `rv-${randomBytes(12).toString("hex")}.${ext}`;
  await mkdir(ROOT, { recursive: true });
  await writeFile(join(ROOT, name), bytes);
  const url = `/uploads/products/${name}`;
  await registerMediaAsset({ path: url, kind: "PHOTO", surface: "REVIEW", userId, bytes: bytes.length });
  return NextResponse.json({ url });
}
