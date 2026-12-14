import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { sniffChatMedia } from "@/lib/specialists/chat-media";
import { transcribeAudio } from "@/lib/voice/transcribe";
import { voiceQuotaSpent } from "@/lib/voice/quota";
import { VOICE_MAX_BYTES, VOICE_TRANSCRIBE_PER_DAY } from "@/lib/voice/rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Речь в текст (слайс GJ).
 *
 * **Ничего не сохраняет и ничего не отправляет:** запись живёт в памяти запроса и
 * уходит вместе с ответом — требование ТЗ «аудио не хранится после отправки, если
 * пользователь не приложил его» выполняется по построению, а не обещанием. Хочет
 * приложить — прикладывает той же дверью вложений, что и голосовое сообщение (FP).
 *
 * Вход обязателен: служба платная, и аноним не должен жечь ключ. Тип читается **по
 * первым байтам** тем же `sniffChatMedia`, что принимает голосовые вложения (правило BB):
 * второй таблицы звуковых форматов рядом с первой не заводим.
 */
export async function POST(req: Request) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const form = await req.formData().catch(() => null);
  const file = form?.get("audio");
  if (!(file instanceof File)) return NextResponse.json({ error: "empty" }, { status: 400 });
  if (file.size === 0) return NextResponse.json({ error: "empty" }, { status: 400 });
  if (file.size > VOICE_MAX_BYTES) return NextResponse.json({ error: "too_large" }, { status: 400 });

  const bytes = new Uint8Array(await file.arrayBuffer());
  const sniffed = sniffChatMedia(bytes.slice(0, 16));
  if (!sniffed || sniffed.kind !== "voice") {
    return NextResponse.json({ error: "bad_type" }, { status: 400 });
  }

  if (await voiceQuotaSpent("transcribe", userId, VOICE_TRANSCRIBE_PER_DAY)) {
    return NextResponse.json({ error: "daily_limit" }, { status: 429 });
  }

  const result = await transcribeAudio({
    bytes,
    filename: `voice.${sniffed.ext}`,
    mime: sniffed.mime,
  });
  if (!result.ok) {
    const status = result.reason === "not_configured" || result.reason === "upstream" || result.reason === "timeout" ? 503 : 400;
    return NextResponse.json({ error: result.reason }, { status });
  }
  return NextResponse.json({ text: result.text, language: result.language, seconds: result.seconds });
}
