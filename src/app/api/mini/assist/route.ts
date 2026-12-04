import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { redis } from "@/lib/redis";
import { assistMiniDraft } from "@/lib/mini/assist";
import { priceHint } from "@/lib/mini/read";
import { isOwnMediaUrl, isMiniUnit } from "@/lib/mini/rules";
import { isProductCategory } from "@/lib/products/categories";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Помощник второго шага мастера (ТЗ 20.1): слова человека → описание, категория, единица,
 * плюс подсказка цены по похожим объявлениям рядом.
 *
 * Своя дверь, а не серверное действие: это платный вызов чужой службы, и у него свой
 * потолок, свой срок и свои коды отказа (приём озвучки BZ и DL).
 *
 * Потолок — 20 обращений в сутки на человека: модель отвечает за деньги, а мастер зовёт
 * её по кнопке. Нет Redis — потолка нет, но дверь не запираем (правило AR).
 */
const DAILY_CALLS = 20;

async function overDailyLimit(userId: string): Promise<boolean> {
  try {
    const day = new Date().toISOString().slice(0, 10);
    const key = `mini:assist:${userId}:${day}`;
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, 60 * 60 * 24);
    return count > DAILY_CALLS;
  } catch {
    return false;
  }
}

const ORIGIN = process.env.PUBLIC_ORIGIN ?? "https://trientes.org";

export async function POST(req: Request) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as
    | { words?: unknown; photos?: unknown; categoryKey?: unknown; unit?: unknown; lat?: unknown; lon?: unknown }
    | null;
  if (!body) return NextResponse.json({ error: "bad_body" }, { status: 400 });

  const words = typeof body.words === "string" ? body.words.slice(0, 1000) : "";
  // Фото отдаём модели **ссылками**, и только свои: чужой адрес в запросе к модели был бы
  // нашим же запросом в чужую сеть (правило BY о своём медиа).
  const photos = (Array.isArray(body.photos) ? body.photos : [])
    .filter((v): v is string => typeof v === "string" && isOwnMediaUrl(v))
    .slice(0, 2)
    .map((p) => `${ORIGIN}${p}`);

  if (!words.trim()) return NextResponse.json({ error: "empty" }, { status: 400 });
  if (await overDailyLimit(userId)) return NextResponse.json({ error: "daily_limit" }, { status: 429 });

  const result = await assistMiniDraft({ words, photoUrls: photos });

  // Подсказка цены считается по нашим данным независимо от того, ответила ли модель:
  // это два разных источника, и молчание одного второй не гасит.
  const lat = typeof body.lat === "number" ? body.lat : null;
  const lon = typeof body.lon === "number" ? body.lon : null;
  const category = isProductCategory(body.categoryKey)
    ? body.categoryKey
    : result.ok && isProductCategory(result.draft.categoryKey)
      ? result.draft.categoryKey
      : null;
  const unit = isMiniUnit(body.unit)
    ? body.unit
    : result.ok && isMiniUnit(result.draft.unit)
      ? result.draft.unit
      : null;
  const hint =
    category && unit ? await priceHint({ categoryKey: category, unit, lat, lon }) : null;

  if (!result.ok) return NextResponse.json({ error: result.reason, hint }, { status: 200 });
  return NextResponse.json({ draft: result.draft, hint });
}
