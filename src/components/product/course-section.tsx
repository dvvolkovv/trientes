import { getTranslations } from "next-intl/server";
import { auth } from "@/auth";
import { LessonPlayer } from "@/components/course/lesson-player";
import { readLessons, readViewerAccess } from "@/lib/courses/read";
import { courseDuration } from "@/lib/courses/rules";
import { intlLocale } from "@/lib/locales";

/**
 * Уроки курса на карточке покупателя (слайс EC, ТЗ — «превью-урок бесплатно», «число
 * уроков, общая длительность»).
 *
 * Общая длительность **считается**, а не хранится: два автора одного числа разошлись бы
 * при правке урока (правило BI). Уроков нет — раздела нет вовсе: цифровая позиция бывает
 * и не видеокурсом (ключ, файл по ссылке), и пустой раздел обещал бы видео (правило BI).
 */
export async function CourseSection({ productId, locale }: { productId: string; locale: string }) {
  const t = await getTranslations({ locale, namespace: "course" });
  const lessons = await readLessons(productId);
  if (lessons.length === 0) return null;

  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  const access = await readViewerAccess(productId, userId);
  const total = courseDuration(lessons);
  const live = access?.state === "live";

  const until = access?.expiresAt
    ? new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeZone: "UTC" }).format(access.expiresAt)
    : null;

  return (
    <section id="course" className="mt-10 scroll-mt-24">
      <h2 className="text-lg font-semibold">{t("title")}</h2>
      <p className="mt-1 text-sm text-muted">
        {t("summary", { lessons: total.lessons, minutes: total.minutes })}
        {total.partial ? ` · ${t("partialDuration")}` : ""}
      </p>

      {access ? (
        <p className="mt-2 text-sm">
          {access.state === "live"
            ? until
              ? t("accessUntil", { date: until, company: access.companyName })
              : t("accessForever", { company: access.companyName })
            : access.state === "expired"
              ? t("accessExpired")
              : t("accessRevoked", { reason: access.revokedReason ?? "" })}
        </p>
      ) : (
        <p className="mt-2 text-sm text-muted">{t("noAccess")}</p>
      )}

      <ul className="mt-4 space-y-3">
        {lessons.map((l, i) => (
          <li key={l.id} className="rounded-lg border border-hairline p-3">
            <p className="text-sm font-semibold">
              {i + 1}. {l.title}
            </p>
            <p className="mt-0.5 text-xs text-muted">
              {l.durationMin ? t("minutes", { n: l.durationMin }) : t("noDuration")}
              {l.freePreview ? ` · ${t("free")}` : ""}
            </p>
            {l.note ? <p className="mt-1 text-sm text-muted">{l.note}</p> : null}
            {!l.hasVideo ? (
              <p className="mt-2 text-xs text-muted">{t("soon")}</p>
            ) : l.freePreview ? (
              <LessonPlayer lessonId={l.id} label={t("watchFree")} variant="secondary" />
            ) : live ? (
              <LessonPlayer lessonId={l.id} label={t("watch")} variant="secondary" />
            ) : (
              <p className="mt-2 text-xs text-muted">{t("locked")}</p>
            )}
          </li>
        ))}
      </ul>

      {live && access?.deviceLimit !== null && access?.deviceLimit !== undefined ? (
        <p className="mt-3 text-xs text-muted">
          {t("deviceNote", { limit: access.deviceLimit, used: access.devices.length })}
        </p>
      ) : null}
    </section>
  );
}
