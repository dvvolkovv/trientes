// Набранный код из письма (слайс IM). Верный код — это и вход, и регистрация:
// ящик есть у учётки — входим в неё, нет — заводим новую с подтверждённой
// почтой и ведём в мастер карточки (слайс IL).
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { clientIp } from "@/lib/client-ip";
import { safeNext } from "@/lib/safe-next";
import { parseCardGoal, welcomeHref } from "@/lib/person/card-steps";
import { checkLoginRateLimit, recordLoginAttempt } from "@/lib/rate-limit";
import { createDatabaseSession } from "@/lib/session";
import { normalizeEmail } from "@/lib/password-reset";
import { RESERVED_USERNAMES } from "@/lib/username";
import { pickLocale } from "@/lib/locales";
import {
  EMAIL_CODE_MAX_ATTEMPTS,
  emailCodeCheckIdentifier,
  emailCodeMatches,
  emailCodeState,
  parseEmailCode,
  suggestUsernameFromEmail,
  usernameCandidates,
} from "@/lib/email-code";

export async function POST(req: Request) {
  const ip = clientIp(req);
  let body: { email?: unknown; code?: unknown; locale?: unknown; next?: unknown; goal?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }
  const email = normalizeEmail(body.email);
  const code = parseEmailCode(body.code);
  if (!email) return NextResponse.json({ error: "email_invalid" }, { status: 400 });
  if (!code) return NextResponse.json({ error: "code_invalid" }, { status: 400 });
  const locale = pickLocale(body.locale);

  // Второй замок над счётчиком попыток строки: с адреса нельзя перебирать
  // коды, раз за разом прося новые.
  const identifier = emailCodeCheckIdentifier(email);
  if ((await checkLoginRateLimit(ip, identifier)).blocked) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const row = await prisma.emailLoginCode.findFirst({
    where: { email, usedAt: null },
    orderBy: { createdAt: "desc" },
  });
  if (!row) return NextResponse.json({ error: "code_missing" }, { status: 400 });
  const state = emailCodeState(row);
  if (state !== "valid") return NextResponse.json({ error: `code_${state}` }, { status: 400 });

  if (!emailCodeMatches(email, code, row.codeHash)) {
    await prisma.emailLoginCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
    await recordLoginAttempt({ ip, identifier, success: false });
    const burned = row.attempts + 1 >= EMAIL_CODE_MAX_ATTEMPTS;
    return NextResponse.json({ error: burned ? "code_burned" : "code_invalid" }, { status: 400 });
  }

  // Гасим условно: два одновременных набора одного кода не дадут два входа.
  const consumed = await prisma.emailLoginCode.updateMany({
    where: { id: row.id, usedAt: null },
    data: { usedAt: new Date() },
  });
  if (consumed.count !== 1) return NextResponse.json({ error: "code_used" }, { status: 400 });

  const now = new Date();
  let userId: string;
  let created = false;
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true, emailVerified: true } });
  if (existing) {
    userId = existing.id;
    // Код и есть доказательство ящика: отмечаем, если ещё не было.
    if (!existing.emailVerified) {
      await prisma.user.update({ where: { id: userId }, data: { emailVerified: now } });
    }
  } else {
    const base = row.username ?? suggestUsernameFromEmail(email);
    let made: string | null = null;
    for (const candidate of usernameCandidates(base)) {
      if (RESERVED_USERNAMES.has(candidate)) continue;
      try {
        const u = await prisma.user.create({
          data: { email, emailVerified: now, username: candidate, preferredLocale: locale },
          select: { id: true },
        });
        made = u.id;
        break;
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
          const target = (err.meta as { target?: string[] } | undefined)?.target ?? [];
          // Ящик заняли между проверкой и записью — это гонка двух вкладок.
          if (target.includes("email")) return NextResponse.json({ error: "code_used" }, { status: 409 });
          continue;
        }
        throw err;
      }
    }
    if (!made) return NextResponse.json({ error: "username_taken" }, { status: 409 });
    userId = made;
    created = true;
  }

  await recordLoginAttempt({ ip, identifier, success: true, userId });
  const cookie = await createDatabaseSession(userId);
  const target = safeNext(body.next, locale);
  const res = NextResponse.json({
    ok: true,
    created,
    redirect: created ? welcomeHref(locale, target, parseCardGoal(body.goal)) : target,
  });
  res.cookies.set(cookie);
  return res;
}
