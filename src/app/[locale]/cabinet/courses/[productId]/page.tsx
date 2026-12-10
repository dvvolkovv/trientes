import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { readLessons, readViewerAccess } from "@/lib/courses/read";
import { courseDuration } from "@/lib/courses/rules";
import { LessonPlayer } from "@/components/course/lesson-player";
import { DeviceList } from "@/components/course/device-list";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { ADMIN_COLUMN } from "@/lib/admin-ui";
import { intlLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/**
 * Курс глазами покупателя (слайс EC): уроки по порядку, плеер и свои устройства.
 *
 * Устройства живут здесь, а не на публичной карточке: это личный список, и отвязывает их
 * сам человек — единственный честный выход из «мест нет» (приём BT).
 */
export default async function MyCoursePage({
  params,
}: {
  params: Promise<{ locale: string; productId: string }>;
}) {
  const { locale, productId } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("myCourses");
  const tc = await getTranslations("course");
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) {
    redirect(`/${locale}/login?next=${encodeURIComponent(`/${locale}/cabinet/courses/${productId}`)}`);
  }

  const access = await readViewerAccess(productId, userId);
  // Чужой курс — 404, а не «нет доступа»: имя чужой покупки посторонний видеть не должен.
  if (!access) notFound();

  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: { name: true, slug: true },
  });
  if (!product) notFound();

  const lessons = await readLessons(productId);
  const total = courseDuration(lessons);
  const live = access.state === "live";
  const until = access.expiresAt
    ? new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeZone: "UTC" }).format(access.expiresAt)
    : null;

  return (
    <main className={`${ADMIN_COLUMN} max-w-[720px] py-10`}>
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <header className="mb-6">
        <h1 className="mb-1 text-[28px] font-bold tracking-[-0.02em]">{product.name}</h1>
        <p className="text-sm text-muted">
          {access.companyName} · {tc("summary", { lessons: total.lessons, minutes: total.minutes })}
        </p>
        <p className="mt-1 text-sm">
          {live
            ? until
              ? tc("accessUntil", { date: until, company: access.companyName })
              : tc("accessForever", { company: access.companyName })
            : access.state === "expired"
              ? tc("accessExpired")
              : tc("accessRevoked", { reason: access.revokedReason ?? "" })}
        </p>
        <Link href={`/${locale}/product/${product.slug}`} className="mt-2 inline-block text-[13px] text-accent">
          {t("openPassport")}
        </Link>
      </header>

      <ul className="flex flex-col gap-3">
        {lessons.map((l, i) => (
          <li key={l.id} className="rounded-[18px] border border-hairline bg-card p-4">
            <p className="text-[15px] font-semibold">
              {i + 1}. {l.title}
            </p>
            <p className="mt-0.5 text-[13px] text-muted">
              {l.durationMin ? tc("minutes", { n: l.durationMin }) : tc("noDuration")}
              {l.freePreview ? ` · ${tc("free")}` : ""}
            </p>
            {l.note ? <p className="mt-1 text-[13px] text-muted">{l.note}</p> : null}
            {!l.hasVideo ? (
              <p className="mt-2 text-xs text-muted">{tc("soon")}</p>
            ) : live || l.freePreview ? (
              <LessonPlayer lessonId={l.id} label={tc("watch")} variant="secondary" />
            ) : (
              <p className="mt-2 text-xs text-muted">{tc("locked")}</p>
            )}
          </li>
        ))}
      </ul>

      <section className="mt-8 rounded-[18px] border border-hairline bg-card p-4">
        <h2 className="mb-2 text-xs uppercase tracking-[0.2em] text-muted">{t("devices.title")}</h2>
        <p className="text-[13px] text-muted">
          {access.deviceLimit === null
            ? t("devices.noLimit")
            : t("devices.limit", { limit: access.deviceLimit, used: access.devices.length })}
        </p>
        <p className="mt-1 text-[12px] text-muted">{t("devices.soft")}</p>
        <DeviceList
          locale={locale}
          devices={access.devices.map((d) => ({
            id: d.id,
            label: d.label,
            lastSeen: new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeZone: "UTC" }).format(d.lastSeenAt),
          }))}
        />
      </section>
    </main>
  );
}
