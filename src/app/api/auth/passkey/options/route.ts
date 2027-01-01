// Вызов для входа по ключу (слайс LF). Имя входа не спрашиваем: ключ живёт в
// устройстве и сам называет учётку.
import { NextResponse } from "next/server";
import { clientIp } from "@/lib/client-ip";
import { checkLoginRateLimit } from "@/lib/rate-limit";
import { startPasskeyLogin } from "@/lib/passkeys/server";


export async function POST(req: Request) {
  if ((await checkLoginRateLimit(clientIp(req), "__passkey__")).blocked) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  return NextResponse.json({ options: await startPasskeyLogin() });
}
