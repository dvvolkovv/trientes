import Link from "next/link";
import { profileHref } from "@/lib/cabinet/profile-tabs";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { countBySource, parseSourceFilter, readFeed } from "@/lib/notifications/read";
import { markFeedRead } from "@/app/actions/notifications";
import { NOTIFY_SOURCES, SOURCE_ICON, sourceLabelKey } from "@/lib/notifications/sources";
import { ADMIN_TAB, ADMIN_TAB_STRIP, adminChoiceLook } from "@/lib/admin-ui";
import { FeedRows } from "@/components/cabinet/feed-rows";

export const dynamic = "force-dynamic";

/**
 * Общий поток человека (слайс GH, ТЗ универсального профиля). Одна лента на все
 * контексты: заказ специалисту не должен потеряться, пока человек в режиме
 * клиента, — поэтому метка источника стоит у каждой строки.
 */
export default async function NotificationsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  const query = await searchParams;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, "/cabinet/notifications");
  const t = await getTranslations();

  const source = parseSourceFilter(query.source);
  const [rows, counts] = await Promise.all([
    readFeed(user.id, { source }),
    countBySource(user.id),
  ]);
  // Открытие ленты и есть прочтение: строки уже на экране.
  await markFeedRead();

  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={t("cabinet.kicker")}
      title={t("notifications.title")}
      backLabel={t("cabinet.hub.back")}
    >
      <p className="mb-5 text-[13px] text-muted">{t("notifications.intro")}</p>

      {total > 0 ? (
        <nav className={`${ADMIN_TAB_STRIP} -mx-4 mb-6 md:mx-0`}>
          <Link
            href={`/${locale}/cabinet/notifications`}
            className={`${ADMIN_TAB} ${adminChoiceLook(null, source === null).className}`}
          >
            {t("notifications.filterAll")} · {total}
          </Link>
          {NOTIFY_SOURCES.filter((key) => (counts[key] ?? 0) > 0).map((key) => (
            <Link
              key={key}
              href={`/${locale}/cabinet/notifications?source=${key}`}
              className={`${ADMIN_TAB} ${adminChoiceLook(null, source === key).className}`}
            >
              {SOURCE_ICON[key]} {t(sourceLabelKey(key))} · {counts[key]}
            </Link>
          ))}
        </nav>
      ) : null}

      <FeedRows locale={locale} rows={rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }))} />

      <p className="mt-6 text-[12px] text-muted">
        <Link href={profileHref(locale, "notifications")} className="underline">
          {t("notifications.settingsLink")}
        </Link>
      </p>
    </CabinetSectionShell>
  );
}
