import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { polishText } from "@/lib/voice/polish";
import { voiceQuotaSpent } from "@/lib/voice/quota";
import { VOICE_POLISH_CHARS, VOICE_POLISH_PER_DAY } from "@/lib/voice/rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * ИИ-правка надиктованного (слайс GJ).
 *
 * Дверь **только правит текст**: она ничего не отправляет и ничего не сохраняет —
 * правленое возвращается в поле ввода, где человек его читает и правит руками, а
 * отправляет той дверью чата, которая уже есть. Отсюда требование ТЗ «без подтверждения
 * пользователя ничего не отправляется» выполняется по построению.
 */
export async function POST(req: Request) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as
    | { text?: unknown; language?: unknown; style?: unknown }
    | null;
  const text = typeof body?.text === "string" ? body.text : "";
  if (!text.trim()) return NextResponse.json({ error: "empty" }, { status: 400 });
  if (text.length > VOICE_POLISH_CHARS) return NextResponse.json({ error: "too_long" }, { status: 400 });

  if (await voiceQuotaSpent("polish", userId, VOICE_POLISH_PER_DAY)) {
    return NextResponse.json({ error: "daily_limit" }, { status: 429 });
  }

  const result = await polishText({
    text,
    spokenLanguage: typeof body?.language === "string" ? body.language : null,
    // Незнакомое слово читается как обычная правка: режим — подсказка модели, и
    // выдумывать по нему отказ незачем (правило DC о негодном значении).
    style: body?.style === "steps" ? "steps" : "message",
  });
  if (!result.ok) {
    const status = result.reason === "not_configured" || result.reason === "upstream" || result.reason === "timeout" ? 503 : 400;
    return NextResponse.json({ error: result.reason }, { status });
  }
  return NextResponse.json({ text: result.text });
}
