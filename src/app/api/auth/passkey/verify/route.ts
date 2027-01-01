// Ответ устройства на вызов входа (слайс LF). Верная подпись — обычный сеанс,
// тот же, что у пароля и кода из письма (`createDatabaseSession`).
import { NextResponse } from "next/server";
import { clientIp } from "@/lib/client-ip";
import { safeNext } from "@/lib/safe-next";
import { pickLocale } from "@/lib/locales";
import { checkLoginRateLimit, recordLoginAttempt } from "@/lib/rate-limit";
import { createDatabaseSession } from "@/lib/session";
import { finishPasskeyLogin } from "@/lib/passkeys/server";

const IDENTIFIER = "__passkey__";

export async function POST(req: Request) {
  const ip = clientIp(req);
  let body: { response?: unknown; locale?: unknown; next?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }
  if ((await checkLoginRateLimit(ip, IDENTIFIER)).blocked) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  const r = await finishPasskeyLogin(body.response);
  if (!r.ok) {
    await recordLoginAttempt({ ip, identifier: IDENTIFIER, success: false, userId: r.userId ?? null });
    return NextResponse.json({ error: r.reason }, { status: 400 });
  }
  await recordLoginAttempt({ ip, identifier: IDENTIFIER, success: true, userId: r.userId });
  const cookie = await createDatabaseSession(r.userId);
  const locale = pickLocale(body.locale);
  const res = NextResponse.json({ ok: true, redirect: safeNext(body.next, locale) });
  res.cookies.set(cookie);
  return res;
}
