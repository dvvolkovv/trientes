import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { canWrite, editorCompany, passportMembership } from "@/lib/products/editor-company";
import { editKind } from "@/lib/products/rules";
import { logCompanyAction } from "@/lib/company-team/journal";
import { AD_VOICE_DEFAULT, AD_VOICE_STYLE_DEFAULT, isAdVoice, isAdVoiceStyle } from "@/lib/ads/rules";
import { PRODUCT_VOICE_PER_DAY, audioTextHash, isAudioChapter } from "@/lib/products/audio";
import { readAudioState } from "@/lib/products/audio-read";
import { synthesizeChapter } from "@/lib/products/voice";
import { VISIBLE_PRODUCT } from "@/lib/products/read";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Озвучка одной главы паспорта нашим синтезом (слайс DL).
 *
 * Маршрут только **записывает файл** и возвращает его адрес с отпечатком текста; строку
 * `ProductAudio` пишет серверное действие `setProductAudio` — дверь к строке одна
 * (правило BI «у числа один автор», приём BZ).
 *
 * Суточный потолок считается по журналу предприятия (`PRODUCT_VOICED`) — он уже есть и
 * неизменяем, своей таблицы под один счётчик не заводим. Счёт идёт **до** работы (приём
 * BC): счёт после записи ограничивает только следующего.
 */
const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");

export async function POST(req: Request) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as
    | { companyId?: string; productId?: string; chapter?: string; voice?: string; style?: string }
    | null;
  if (!body?.companyId || !body.productId) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  if (!isAudioChapter(body.chapter)) return NextResponse.json({ error: "bad_chapter" }, { status: 400 });

  // Та же калитка, что у правки паспорта: озвучка — часть паспорта, а не реклама.
  const gate = await editorCompany(body.companyId, userId);
  if (!canWrite(gate, "products")) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const product = await prisma.product.findFirst({
    where: { id: body.productId, ...VISIBLE_PRODUCT },
    select: {
      id: true, name: true, brand: true, description: true, usage: true,
      kind: true, category: true, attributes: true, language: true,
      ownerCompanyId: true, createdByCompanyId: true, publishedAt: true,
      suspendedAt: true, mergedIntoId: true, deletedAt: true,
    },
  });
  if (!product) return NextResponse.json({ error: "not_found" }, { status: 404 });

  // Та же починка, что у действия записи (слайс ED): прежде синтез стоил денег любому
  // залистованному предприятию на любом видимом паспорте.
  const membership = await passportMembership(product.id, gate?.id ?? null);
  const kind = editKind(product, gate, membership);
  if (kind === "forbidden" || kind === "revision") return NextResponse.json({ error: "forbidden" }, { status: 403 });
  if (kind === "member" && !(membership?.blocks ?? []).includes("media")) {
    return NextResponse.json({ error: "blocks_forbidden" }, { status: 403 });
  }

  const states = await readAudioState(product.id, product);
  const state = states.find((s) => s.chapter === body.chapter);
  // Главы без текста не бывает: файл на полторы секунды тишины мы бы продали за правду.
  if (!state || !state.text) return NextResponse.json({ error: "chapter_empty" }, { status: 400 });

  // Своя запись автора сильнее нашей (правило BY/BZ), и проверяется она **до** вызова
  // службы: иначе мы платим за синтез, который действие всё равно отвергнет (поймано
  // живым прогоном).
  const own = await prisma.productAudio.findUnique({
    where: { productId_chapter: { productId: product.id, chapter: body.chapter } },
    select: { generated: true },
  });
  if (own && own.generated === false) {
    return NextResponse.json({ error: "own_recording_kept" }, { status: 409 });
  }

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const used = await prisma.companyActionLog.count({
    where: { companyId: body.companyId, action: "PRODUCT_VOICED", createdAt: { gte: since } },
  });
  if (used >= PRODUCT_VOICE_PER_DAY) return NextResponse.json({ error: "voice_daily_limit" }, { status: 429 });

  const voice = isAdVoice(body.voice) ? body.voice : AD_VOICE_DEFAULT;
  const style = isAdVoiceStyle(body.style) ? body.style : AD_VOICE_STYLE_DEFAULT;
  const result = await synthesizeChapter({
    chapter: body.chapter,
    text: state.text,
    voice,
    style,
    language: product.language,
  });
  if (!result.ok) {
    // Три разные беды — «не настроено», «слишком длинно» и «служба молчит», и человеку
    // надо знать, что делать (правило BG о погасшей кнопке).
    const status = result.reason === "too_long" ? 400 : result.reason === "not_configured" ? 503 : 502;
    return NextResponse.json({ error: `voice_${result.reason}` }, { status });
  }

  const id = randomBytes(16).toString("hex");
  const dir = join(ROOT, body.companyId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${id}.mp3`), result.bytes);

  await logCompanyAction({
    companyId: body.companyId,
    actorUserId: userId,
    action: "PRODUCT_VOICED",
    subject: `${product.name} · ${body.chapter}`,
  });

  return NextResponse.json({
    ok: true,
    url: `/uploads/products/${body.companyId}/${id}.mp3`,
    voice,
    style,
    language: product.language,
    textHash: audioTextHash(state.text),
    size: result.bytes.length,
    remaining: Math.max(0, PRODUCT_VOICE_PER_DAY - used - 1),
  });
}
