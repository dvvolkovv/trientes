import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { auth } from "@/auth";
import { readGiftByToken } from "@/lib/gifts/read";
import { hashGiftToken } from "@/lib/gifts/token";
import { acceptAllowed } from "@/lib/gifts/rules";
import { AcceptGift } from "@/components/gifts/accept-gift";
import { ADMIN_BUTTON, ADMIN_COLUMN } from "@/lib/admin-ui";
import { formatZoneClock } from "@/lib/classes/rules";
import { intlLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/**
 * Страница подарка (слайс HR). Предъявитель, как билет DI и копия чека CK, — поэтому
 * `noindex`. Гость видит то же, что получатель, и вход с `?next=` сюда же: ТЗ прямо
 * допускает, что у получателя учётной записи ещё нет.
 */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function GiftPage({
  params,
}: {
  params: Promise<{ locale: string; token: string }>;
}) {
  const { locale, token } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("gift");
  const now = new Date();
  const gift = await readGiftByToken(hashGiftToken(token), now);
  if (!gift || !gift.subject) notFound();

  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  const allowed = userId ? acceptAllowed(gift, userId, now) : null;
  const subject = gift.subject;
  const fmt = new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "long" });

  return (
    <main className={`${ADMIN_COLUMN} min-w-0`}>
      <h1 className="text-[22px] font-semibold leading-tight">{t("pageTitle")}</h1>

      <section className="min-w-0 space-y-2 rounded-[16px] border border-hairline bg-card p-4">
        <p className="text-[11.5px] uppercase tracking-wide text-muted">
          {subject.kind === "PASS" ? t("kind.pass") : t("kind.booking")}
        </p>
        <p className="text-[17px] font-semibold leading-tight">{subject.title}</p>
        <p className="text-[13px] text-muted">{subject.companyName}</p>

        {subject.startsAt && subject.timezone ? (
          <p className="text-[13px]">
            {formatZoneClock(subject.startsAt, subject.timezone, locale)}
            {subject.placeName ? ` · ${subject.placeName}` : ""}
          </p>
        ) : null}

        {subject.kind === "PASS" ? (
          <p className="text-[13px]">
            {subject.totalVisits === null
              ? t("passUnlimited")
              : t("passVisits", { n: subject.totalVisits })}
            {subject.expiresAt ? ` · ${t("passUntil", { date: fmt.format(subject.expiresAt) })}` : ""}
          </p>
        ) : null}

        {subject.dueAmount && subject.dueCurrency ? (
          <p className="text-[13px] font-semibold">
            {t("dueAtDoor", { amount: subject.dueAmount, currency: subject.dueCurrency })}
          </p>
        ) : null}
      </section>

      <section className="min-w-0 space-y-2 rounded-[16px] border border-hairline bg-card p-4">
        <p className="text-[13px]">
          {gift.giverName ? t("fromNamed", { who: gift.giverName }) : t("fromAnon")}
        </p>
        {gift.message ? (
          <p className="whitespace-pre-wrap break-words rounded-[12px] bg-card-alt p-3 text-[13.5px] [overflow-wrap:anywhere]">{gift.message}</p>
        ) : null}
        <p className="text-[12px] text-muted">{t("until", { date: fmt.format(gift.expiresAt) })}</p>
      </section>

      <section className="space-y-2">
        {!userId ? (
          <>
            <p className="text-[13px] text-muted">{t("signInHint")}</p>
            <Link href={`/${locale}/login?next=/${locale}/gift/${token}`} className={ADMIN_BUTTON}>
              {t("signIn")}
            </Link>
          </>
        ) : allowed && allowed.ok ? (
          <>
            <AcceptGift token={token} locale={locale} />
            <p className="text-[12px] text-muted">{t("acceptHint")}</p>
          </>
        ) : (
          <p className="text-[13px] text-muted">{t(`error.${allowed?.reason ?? "expired"}`)}</p>
        )}
      </section>
    </main>
  );
}
