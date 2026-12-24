import { NextResponse } from "next/server";
import { safeNext } from "@/lib/safe-next";
import { parseCardGoal, welcomeHref } from "@/lib/person/card-steps";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { clientIp } from "@/lib/client-ip";
import { hashPassword } from "@/lib/password";
import { validateUsername } from "@/lib/username";
import { checkRegisterRateLimit, recordLoginAttempt } from "@/lib/rate-limit";
import { createDatabaseSession } from "@/lib/session";
import { notifyUser } from "@/lib/notify";
import { requireCaptcha } from "@/lib/captcha-guard";

const SITE_ORIGIN = process.env.PUBLIC_ORIGIN ?? "https://trientes.org";

const MIN_PASSWORD = 8;
const MAX_PASSWORD = 200;

export async function POST(req: Request) {
  const ip = clientIp(req);
  const limit = await checkRegisterRateLimit(ip);
  if (limit.blocked) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  let body: {
    username?: unknown;
    password?: unknown;
    email?: unknown;
    locale?: unknown;
    next?: unknown;
    captcha?: unknown;
    goal?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  // Капча проверяется после разбора тела, но до записи в LoginAttempt: иначе
  // непройденная проверка тикала бы ограничитель честного человека.
  const captcha = await requireCaptcha(req, body.captcha);
  if (!captcha.ok) return NextResponse.json({ error: captcha.reason }, { status: 400 });

  const v = validateUsername(String(body.username ?? ""));
  if (!v.ok) return NextResponse.json({ error: v.reason }, { status: 400 });

  const password = String(body.password ?? "");
  if (password.length < MIN_PASSWORD) {
    return NextResponse.json({ error: "password_too_short" }, { status: 400 });
  }
  if (password.length > MAX_PASSWORD) {
    return NextResponse.json({ error: "password_too_long" }, { status: 400 });
  }

  const emailRaw = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const email = emailRaw.length > 0 ? emailRaw : null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: "email_invalid" }, { status: 400 });
  }

  const locale = typeof body.locale === "string" ? body.locale : "en";

  const passwordHash = await hashPassword(password);

  // Record a "registration attempt" first so rate-limit ticks even if the next
  // step errors out (e.g. duplicate username): otherwise an attacker could
  // probe usernames without cost.
  await recordLoginAttempt({ ip, identifier: "__register__", success: true });

  let userId: string;
  try {
    const user = await prisma.$transaction(async (tx) => {
      const u = await tx.user.create({
        data: { username: v.value, passwordHash, email },
      });
      await tx.account.create({
        data: {
          userId: u.id,
          type: "credentials",
          provider: "credentials",
          providerAccountId: u.id,
        },
      });
      return u;
    });
    userId = user.id;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const target = (err.meta as { target?: string[] } | undefined)?.target ?? [];
      if (target.includes("username")) {
        return NextResponse.json({ error: "username_taken" }, { status: 409 });
      }
      if (target.includes("email")) {
        return NextResponse.json({ error: "email_taken" }, { status: 409 });
      }
    }
    throw err;
  }

  const cookie = await createDatabaseSession(userId);

  // Welcome message — best-effort, never blocks signup. Goes to email since
  // Telegram isn't linked at signup time via this path.
  void notifyUser({ source: "account",
    userId,
    text: `👋 Welcome to Trientes!\nYour cabinet: ${SITE_ORIGIN}/${locale}/cabinet`,
    subject: "Welcome to Trientes",
  }).catch(() => {});

  // Новый человек попадает в мастер карточки (слайс IL), а место, откуда его
  // позвали зарегистрироваться, уезжает возвратом — экран «Готово» вернёт туда.
  const res = NextResponse.json({
    ok: true,
    redirect: welcomeHref(locale, safeNext(body.next, locale), parseCardGoal(body.goal)),
  });
  res.cookies.set(cookie);
  return res;
}
