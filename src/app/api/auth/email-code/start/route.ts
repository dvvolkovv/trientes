// Просьба о коде на почту (слайс IM). Ответ всегда `{ ok: true }`, кроме
// громких отказов, которые ничего не говорят о наших пользователях: негодный
// адрес, негодный ник, капча, частота. Отличить «такой ящик у нас есть» от
// «нет» снаружи нельзя — тот же разбор, что у сброса пароля.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { clientIp } from "@/lib/client-ip";
import { sendEmail } from "@/lib/email";
import { pickLocale } from "@/lib/locales";
import { recordLoginAttempt } from "@/lib/rate-limit";
import { requireCaptcha } from "@/lib/captcha-guard";
import { normalizeEmail } from "@/lib/password-reset";
import { validateUsername } from "@/lib/username";
import { rawMessage } from "@/lib/messages-raw";
import {
  EMAIL_CODE_IDENTIFIER_PREFIX,
  EMAIL_CODE_TTL_MS,
  EMAIL_CODE_WINDOW_MS,
  emailCodeExpiry,
  emailCodeIdentifier,
  evalEmailCodeLimit,
  generateEmailCode,
  hashEmailCode,
} from "@/lib/email-code";

export async function POST(req: Request) {
  const ip = clientIp(req);
  let body: { email?: unknown; username?: unknown; locale?: unknown; captcha?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  // Письмо уходит на чужой ящик — анонимная дверь идёт через капчу (AR).
  const captcha = await requireCaptcha(req, body.captcha);
  if (!captcha.ok) return NextResponse.json({ error: captcha.reason }, { status: 400 });

  const email = normalizeEmail(body.email);
  if (!email) return NextResponse.json({ error: "email_invalid" }, { status: 400 });

  // Ник проверяется только по форме: занятость здесь выдала бы, есть ли у нас
  // этот ящик (у существующей учётки ник не нужен). Занятый ник при заведении
  // получает хвост цифр, и мастер карточки даст его поправить.
  let username: string | null = null;
  if (typeof body.username === "string" && body.username.trim()) {
    const v = validateUsername(body.username);
    if (!v.ok) return NextResponse.json({ error: v.reason }, { status: 400 });
    username = v.value;
  }

  const since = new Date(Date.now() - EMAIL_CODE_WINDOW_MS);
  const [requestsByIp, requestsByMailbox] = await Promise.all([
    prisma.loginAttempt.count({
      where: { ip, identifier: { startsWith: EMAIL_CODE_IDENTIFIER_PREFIX }, createdAt: { gte: since } },
    }),
    prisma.loginAttempt.count({
      where: { identifier: emailCodeIdentifier(email), createdAt: { gte: since } },
    }),
  ]);
  if (evalEmailCodeLimit({ requestsByIp, requestsByMailbox }).blocked) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  // Запись до отправки: сбой почты не должен открывать путь мимо ограничения.
  await recordLoginAttempt({ ip, identifier: emailCodeIdentifier(email), success: true });

  // Работает только последний код: прежние невостребованные гасим.
  await prisma.emailLoginCode.deleteMany({ where: { email, usedAt: null } });
  const code = generateEmailCode();
  await prisma.emailLoginCode.create({
    data: { email, codeHash: hashEmailCode(email, code), username, expiresAt: emailCodeExpiry(), requestIp: ip },
  });

  // Письмо на языке кабинета, если кабинет есть, иначе на языке страницы.
  const existing = await prisma.user.findUnique({ where: { email }, select: { preferredLocale: true } });
  const locale = pickLocale(existing?.preferredLocale ?? body.locale);
  const minutes = Math.round(EMAIL_CODE_TTL_MS / 60000);
  const [greeting, bodyText, ignore, subject] = await Promise.all([
    rawMessage(locale, "emailCode.mail.greeting"),
    rawMessage(locale, "emailCode.mail.body", { minutes }),
    rawMessage(locale, "emailCode.mail.ignore"),
    rawMessage(locale, "emailCode.mail.subject", { code }),
  ]);
  const text = [greeting, bodyText, code, ignore].join("\n\n");
  const sent = await sendEmail({ to: email, subject, text });
  if (!sent.ok) console.error("[email-code] email failed", { reason: sent.reason });

  // Уборка: строки старше суток никому не нужны.
  await prisma.emailLoginCode.deleteMany({
    where: { createdAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
  });

  return NextResponse.json({ ok: true });
}
