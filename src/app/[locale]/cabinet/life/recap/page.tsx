import Link from "next/link";
import { redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { LineIcon } from "@/components/icons/line-icon";
import type { LineIconName } from "@/lib/ui/line-icons";
import { intlLocale } from "@/lib/locales";
import { ADMIN_PILL, adminChoiceLook } from "@/lib/admin-ui";
import { prisma } from "@/lib/prisma";
import { zonedStartOfDay } from "@/lib/reports/period";
import { lifeTimezone, shiftMonth } from "@/lib/life/rules";
import { readLifeRange } from "@/lib/life/read";
import { badgesOf, parsePeriod, recapOf, yearAgoDay, type BadgeKey } from "@/lib/life/recap";

export const dynamic = "force-dynamic";

const BADGE_ICON: Record<BadgeKey, LineIconName> = {
  firstPurchase: "bag",
  twoCities: "globe",
  tenClasses: "cal",
  praise: "star",
  firstGift: "gift",
  firstReview: "chat",
  fivePlaces: "pin",
};

/** Начало летописи для значков: всё, что было с заведения учётной записи. */
const EPOCH = new Date(Date.UTC(2024, 0, 1));

/** Где — без повторов: название места часто уже несёт имя продавца или город. */
function placeLine(title: string, place: string | null, city: string | null): string {
  const parts: string[] = [];
  if (place && place !== title) parts.push(place);
  if (city && !(place ?? "").includes(city)) parts.push(city);
  return parts.join(", ");
}

export default async function LifeRecapPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ p?: string; m?: string; y?: string }>;
}) {
  const { locale } = await params;
  const sp = await searchParams;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, "/cabinet/life/recap");
  if (!user.lifeEnabledAt) redirect(`/${locale}/cabinet/life`);
  const t = await getTranslations("life");
  const tc = await getTranslations();

  const { tz, named } = lifeTimezone(user.timezone);
  const now = new Date();
  const period = parsePeriod(sp, now, tz);
  const from =
    period.kind === "month" ? zonedStartOfDay(`${period.month}-01`, tz) : zonedStartOfDay(`${period.year}-01-01`, tz);
  const to =
    period.kind === "month"
      ? zonedStartOfDay(`${shiftMonth(period.month, 1)}-01`, tz)
      : zonedStartOfDay(`${period.year + 1}-01-01`, tz);
  const agoDay = yearAgoDay(now, tz);
  const agoFrom = agoDay ? zonedStartOfDay(agoDay, tz) : null;
  const agoTo = agoDay ? new Date(agoFrom!.getTime() + 36 * 3600_000) : null;

  const [periodRead, agoRead, allRead, praised, reviews] = await Promise.all([
    readLifeRange(user.id, from, to),
    agoFrom && agoTo ? readLifeRange(user.id, agoFrom, agoTo) : Promise.resolve(null),
    readLifeRange(user.id, EPOCH, now),
    prisma.classBooking.count({ where: { userId: user.id, praisedAt: { not: null } } }),
    prisma.productReview.count({ where: { userId: user.id } }),
  ]);
  const recap = recapOf(periodRead.events, tz);
  const L = intlLocale(locale);
  // Окно «год назад» читается с запасом в полдня, точный день решает пояс.
  const dayFmtKey = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
  const ago = (agoRead?.events ?? []).filter((e) => dayFmtKey.format(e.at) === agoDay);
  const badges = badgesOf(allRead.events, { praised, reviews }, tz);
  const earned = badges.filter((b) => b.earned).length;

  const periodLabel =
    period.kind === "month"
      ? new Intl.DateTimeFormat(L, { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(`${period.month}-15T00:00:00Z`))
      : String(period.year);
  const dayLong = new Intl.DateTimeFormat(L, { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });
  const money = (v: number, c: string) => {
    try {
      return new Intl.NumberFormat(L, { style: "currency", currency: c }).format(v);
    } catch {
      return `${v} ${c}`;
    }
  };
  const base = `/${locale}/cabinet/life/recap`;
  const curMonth = period.kind === "month" ? period.month : `${period.year}-01`;
  const curYear = period.kind === "year" ? period.year : Number(period.month.slice(0, 4));
  const prevHref = period.kind === "month" ? `${base}?m=${shiftMonth(period.month, -1)}` : `${base}?p=year&y=${period.year - 1}`;
  const nextHref = period.kind === "month" ? `${base}?m=${shiftMonth(period.month, 1)}` : `${base}?p=year&y=${period.year + 1}`;
  const pill = (on: boolean) => `${ADMIN_PILL} ${adminChoiceLook(null, on).className}`;

  const stat = (label: string, value: string | number) => (
    <div className="rounded-[14px] border border-hairline bg-card p-3">
      <div className="num text-xl font-semibold">{value}</div>
      <div className="text-xs text-muted">{label}</div>
    </div>
  );

  return (
    <CabinetSectionShell locale={locale} kicker={tc("cabinet.kicker")} title={t("recap.title")} backLabel={tc("cabinet.hub.back")}>
      <div className="mx-auto max-w-[760px] space-y-6">
        <Link href={`/${locale}/cabinet/life`} className={pill(false)}>
          {t("recap.backToFeed")}
        </Link>

        {ago.length > 0 && agoDay ? (
          <section className="space-y-2 rounded-[18px] border border-hairline bg-card p-4">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">
              {t("recap.yearAgo", { date: dayLong.format(new Date(`${agoDay}T12:00:00Z`)) })}
            </h2>
            <ul className="space-y-2">
              {ago.map((e) => (
                <li key={`${e.kind}:${e.refId}`} className="min-w-0 break-words text-sm">
                  <span className="font-semibold">{t(`kind.${e.kind}`)}</span>
                  {e.title ? ` · ${e.title}` : ""}
                  {placeLine(e.title, e.place, e.city) ? <span className="text-muted"> · {placeLine(e.title, e.place, e.city)}</span> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Link href={`${base}?m=${curMonth}`} className={pill(period.kind === "month")}>
              {t("recap.month")}
            </Link>
            <Link href={`${base}?p=year&y=${curYear}`} className={pill(period.kind === "year")}>
              {t("recap.year")}
            </Link>
          </div>
          <div className="flex items-center justify-between gap-2">
            <Link href={prevHref} className={pill(false)}>
              {t("prevMonth")}
            </Link>
            <span className="min-w-0 flex-1 break-words text-center font-semibold first-letter:uppercase">{periodLabel}</span>
            <Link href={nextHref} className={pill(false)}>
              {t("nextMonth")}
            </Link>
          </div>

          {recap.total === 0 ? (
            <p className="text-sm text-muted">{t("recap.empty")}</p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {stat(t("recap.stat.purchases"), recap.purchases)}
                {stat(t("recap.stat.classes"), recap.classesAttended)}
                {stat(t("recap.stat.places"), recap.places)}
                {stat(t("recap.stat.cities"), recap.cities.length)}
                {stat(t("recap.stat.gifts"), recap.giftsGiven + recap.giftsReceived)}
                {stat(t("recap.stat.marks"), recap.marks)}
              </div>
              {recap.classesUnmarked > 0 ? (
                <p className="text-xs text-muted">{t("recap.unmarked", { count: recap.classesUnmarked })}</p>
              ) : null}
              {recap.spend.length > 0 ? (
                <p className="break-words text-sm">
                  {t("recap.spend")}{" "}
                  <span className="num">{recap.spend.map((s) => money(s.value, s.currency)).join(" · ")}</span>
                </p>
              ) : null}
              {recap.spend.length > 1 ? <p className="text-xs text-muted">{t("recap.currenciesApart")}</p> : null}
              {recap.cities.length > 0 ? (
                <p className="break-words text-sm">
                  {t("recap.citiesList")} {recap.cities.join(" · ")}
                </p>
              ) : null}
              {recap.busiestDay ? (
                <p className="text-sm">
                  {t("recap.busiest", {
                    date: dayLong.format(new Date(`${recap.busiestDay.day}T12:00:00Z`)),
                    count: recap.busiestDay.count,
                  })}
                </p>
              ) : null}
            </>
          )}
          <p className="rounded-[14px] border border-hairline bg-card p-3 text-xs text-muted">{t("recap.noCashback")}</p>
        </section>

        <section className="space-y-3">
          <div>
            <h2 className="font-semibold">{t("badges.title")}</h2>
            <p className="text-sm text-muted">{t("badges.lead", { earned, total: badges.length })}</p>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {badges.map((b) => (
              <div
                key={b.key}
                className={`min-w-0 space-y-1 rounded-[14px] border p-3 ${b.earned ? "border-accent/50 bg-card" : "border-hairline bg-card opacity-60"}`}
              >
                <span className={b.earned ? "text-accent" : "text-muted"}>
                  <LineIcon name={BADGE_ICON[b.key]} />
                </span>
                <p className="break-words text-sm font-semibold">{t(`badges.name.${b.key}`)}</p>
                <p className="break-words text-xs text-muted">
                  {b.earned
                    ? b.detail ?? t("badges.earned")
                    : b.progress
                      ? t("badges.progress", { have: b.progress.have, need: b.progress.need })
                      : t("badges.notYet")}
                </p>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted">{t("badges.note")}</p>
        </section>

        {!named ? <p className="text-xs text-muted">{t("utcNote")}</p> : null}
      </div>
    </CabinetSectionShell>
  );
}
