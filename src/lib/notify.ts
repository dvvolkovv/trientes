// Unified notification helpers. Channels in priority order: Telegram, then
// Email. Both are best-effort: if a channel is unconfigured or fails, we just
// skip it and report which channels actually delivered.

import { prisma } from "@/lib/prisma";
import { sendEmail } from "@/lib/email";
import { sendWebPushToUser } from "@/lib/notify-web-push";
import { channelVerdict, dayStart } from "@/lib/notifications/rules";
import { URGENT_SOURCES, type NotifySource } from "@/lib/notifications/sources";

export type NotifyChannel = "telegram" | "email" | "webpush";

export type NotifyInput = {
  userId: string;
  text: string;        // plain text body (also used as Telegram message)
  subject?: string;    // email subject; falls back to first line of `text`
  html?: string;       // optional rich HTML for email; falls back to <pre>text</pre>
  url?: string;        // deep link used by the web-push notification onclick
  /**
   * Метка источника для общего потока (слайс GH, ТЗ универсального профиля).
   * Поле обязательное и без умолчания: забытый вызов должен падать на сборке, а
   * не класть в ленту «Прочее» (правило BE об обязательном разделе у `canWrite`).
   */
  source: NotifySource;
  /** Чьё это предприятие, когда уведомление рабочее. */
  companyId?: string | null;
  /**
   * Не класть запись в ленту: для уведомлений, которые человек получает **до**
   * того, как у него есть кабинет, или вместо него (подтверждение почты).
   * Умолчание — класть.
   */
  skipFeed?: true;
};

export type NotifyResult = {
  delivered: NotifyChannel[];
  skipped: { channel: NotifyChannel; reason: string }[];
  /** Почему каналы промолчали целиком: тихие часы или дневной предел человека. */
  held?: "quiet_hours" | "daily_limit";
  /** Строка ленты, если она заведена. */
  notificationId?: string;
};

// Send a Telegram message via the existing TELEGRAM_BOT_TOKEN. The user must
// have started a conversation with the bot at least once (or signed in via the
// Telegram Login widget) for this to succeed — Telegram does not let bots DM
// arbitrary users.
/** Срок одного запроса в Telegram. */
export const TELEGRAM_TIMEOUT_MS = 8_000;

export async function sendTelegram(chatId: string, text: string): Promise<{ ok: boolean; reason?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { ok: false, reason: "no_token" };
  try {
    // Срок запроса: уведомление уходит из серверного действия (ответ сотруднику,
    // рассылка магазина), и молчащий Telegram держал бы само действие.
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      cache: "no-store",
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return { ok: false, reason: `tg_http_${res.status}: ${body.slice(0, 120)}` };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : "fetch_error" };
  }
}

// Email goes through the shared src/lib/email.ts wrapper (Mailcow SMTP). That
// helper already no-ops silently when SMTP_USER/SMTP_PASS are unset.

// Resolve the Telegram chat ID for a user from their linked Account (Telegram
// Login Widget stores it as providerAccountId). Returns null if not linked.
async function telegramChatIdForUser(userId: string): Promise<string | null> {
  const account = await prisma.account.findFirst({
    where: { userId, provider: "telegram" },
    select: { providerAccountId: true },
  });
  return account?.providerAccountId ?? null;
}

export async function notifyUser(input: NotifyInput): Promise<NotifyResult> {
  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: {
      email: true, emailVerified: true,
      notifyTelegram: true, notifyEmail: true, notifyWebPush: true,
      timezone: true, quietFrom: true, quietTo: true, notifyDailyLimit: true,
    },
  });
  if (!user) return { delivered: [], skipped: [{ channel: "telegram", reason: "no_user" }] };

  const now = new Date();
  const title = input.subject ?? input.text.split("\n", 1)[0]!.slice(0, 160);

  // Тихие часы и дневной предел гасят каналы, а не ленту: запись о событии
  // человек должен найти в любом случае (спека GH, раздел 3).
  const settings = {
    timezone: user.timezone,
    quietFrom: user.quietFrom,
    quietTo: user.quietTo,
    dailyLimit: user.notifyDailyLimit,
  };
  let sentToday = 0;
  if (settings.dailyLimit != null) {
    // Предел считает **несрочные** прерывания: иначе весть о деньгах тихо
    // отбирала бы у человека его же настройку, и после трёх платежей он не
    // услышал бы ни одного сообщения (поймано живым прогоном GH).
    sentToday = await prisma.userNotification.count({
      where: {
        userId: input.userId,
        deliveredAt: { gte: dayStart(now, settings.timezone) },
        source: { notIn: [...URGENT_SOURCES] },
      },
    });
  }
  const verdict = channelVerdict(input.source, settings, sentToday, now);

  const delivered: NotifyChannel[] = [];
  const skipped: { channel: NotifyChannel; reason: string }[] = [];

  if (!verdict.send) {
    const notificationId = await recordFeed(input, title, [], verdict.reason, now);
    return {
      delivered: [],
      skipped: (["telegram", "email", "webpush"] as NotifyChannel[]).map((channel) => ({
        channel,
        reason: verdict.reason,
      })),
      held: verdict.reason,
      ...(notificationId ? { notificationId } : {}),
    };
  }

  if (user.notifyTelegram) {
    const chatId = await telegramChatIdForUser(input.userId);
    if (!chatId) {
      skipped.push({ channel: "telegram", reason: "not_linked" });
    } else {
      const r = await sendTelegram(chatId, input.text);
      if (r.ok) delivered.push("telegram");
      else skipped.push({ channel: "telegram", reason: r.reason ?? "unknown" });
    }
  } else {
    skipped.push({ channel: "telegram", reason: "opted_out" });
  }

  if (user.notifyEmail) {
    if (!user.email) {
      skipped.push({ channel: "email", reason: "no_address" });
    } else if (!user.emailVerified) {
      // Hard gate: never send to an unverified address — protects us from being
      // weaponised to spam strangers whose addresses someone put in their profile.
      skipped.push({ channel: "email", reason: "not_verified" });
    } else {
      const subject = input.subject ?? input.text.split("\n", 1)[0]!.slice(0, 120);
      const r = await sendEmail({ to: user.email, subject, text: input.text, html: input.html });
      if (r.ok) delivered.push("email");
      else skipped.push({ channel: "email", reason: r.reason ?? "unknown" });
    }
  } else {
    skipped.push({ channel: "email", reason: "opted_out" });
  }

  if (user.notifyWebPush) {
    const subject = input.subject ?? input.text.split("\n", 1)[0]!.slice(0, 120);
    const r = await sendWebPushToUser(input.userId, {
      title: subject,
      body: input.text.slice(0, 480),
      url: input.url,
      tag: input.subject,
    });
    if (r.sent > 0) delivered.push("webpush");
    else skipped.push({ channel: "webpush", reason: r.pruned > 0 ? "all_expired" : "no_subscriptions" });
  } else {
    skipped.push({ channel: "webpush", reason: "opted_out" });
  }

  const notificationId = await recordFeed(
    input,
    title,
    delivered,
    null,
    delivered.length > 0 ? now : null,
  );
  return { delivered, skipped, ...(notificationId ? { notificationId } : {}) };
}

/**
 * Строка общего потока. Сбой записи уведомление не роняет (прецеденты `ensureCase`
 * AN и `logCompanyAction` BE): весть человеку дороже строки в ленте.
 */
async function recordFeed(
  input: NotifyInput,
  title: string,
  channels: NotifyChannel[],
  heldReason: "quiet_hours" | "daily_limit" | null,
  deliveredAt: Date | null,
): Promise<string | null> {
  if (input.skipFeed) return null;
  try {
    const row = await prisma.userNotification.create({
      data: {
        userId: input.userId,
        source: input.source,
        companyId: input.companyId ?? null,
        title,
        // Первая строка уже ушла в заголовок — в тело кладём текст целиком:
        // обрезать его значило бы потерять то, чего в канале не было.
        body: input.text.slice(0, 4000),
        url: input.url ?? null,
        channels,
        heldReason,
        deliveredAt,
      },
      select: { id: true },
    });
    return row.id;
  } catch (e) {
    console.error("notification_feed_failed", input.userId, input.source, e);
    return null;
  }
}
