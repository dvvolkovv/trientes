import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { clientIp } from "@/lib/client-ip";
import { requireCaptcha } from "@/lib/captcha-guard";
import { submitMediaClaim } from "@/lib/media/claims";

export const dynamic = "force-dynamic";

/**
 * Жалоба правообладателя на материал (ТЗ ядра 12.7, слайс EK).
 *
 * Анонимная дверь, как у жалобы на точку и на паспорт: правообладатель у нас обычно не
 * заведён вовсе, и требование входа означало бы, что фотограф, у которого украли снимок,
 * сказать нам ничего не может. Поэтому капча (AR) и суточные потолки.
 */
const STATUS: Record<string, number> = {
  path_unknown: 404,
  already_held: 409,
  too_soon: 429,
  too_many: 429,
};

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "path_unknown" }, { status: 400 });
  }

  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;

  // Вошедший капчу не видит: `requireCaptcha` сам пропускает его.
  const captcha = await requireCaptcha(req, body.captcha);
  if (!captcha.ok) return NextResponse.json({ error: captcha.reason }, { status: 400 });

  const res = await submitMediaClaim({
    path: body.path,
    name: body.name,
    email: body.email,
    org: body.org,
    basis: body.basis,
    statement: body.statement,
    signature: body.signature,
    declaration: body.declaration,
    ip: clientIp(req),
    userId,
  });
  if (res.ok) return NextResponse.json({ ok: true });
  return NextResponse.json({ error: res.reason }, { status: STATUS[res.reason] ?? 400 });
}
