import Link from "next/link";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { PlaceMap } from "@/components/map/place-map";
import { LineIcon } from "@/components/icons/line-icon";
import type { LineIconName } from "@/lib/ui/line-icons";
import { intlLocale } from "@/lib/locales";
import { ADMIN_PILL, adminChoiceLook } from "@/lib/admin-ui";
import { citiesOf, groupByDay, lifeTimezone, parseMonth, pathPoints, shiftMonth, type LifeEvent, type LifeKind } from "@/lib/life/rules";
import { readLifeMonth } from "@/lib/life/read";
import { LifeDisable, LifeEnable, LifeEventAction, LifeMarkForm } from "@/components/life/life-controls";
import { LifeTrips, type TripRow } from "@/components/life/life-trips";
import { prisma } from "@/lib/prisma";
import { dayKey } from "@/lib/life/rules";
import { tripState } from "@/lib/life/trip";

export const dynamic = "force-dynamic";

const KIND_ICON: Record<LifeKind, LineIconName> = {
  purchase: "receipt",
  class: "cal",
  giftGiven: "gift",
  giftReceived: "gift",
  mark: "pin",
};

export default async function LifePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ m?: string; city?: string }>;
}) {
  const { locale } = await params;
  const sp = await searchParams;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, "/cabinet/life");
  const t = await getTranslations("life");
  const tc = await getTranslations();
  const shell = (children: React.ReactNode) => (
    <CabinetSectionShell locale={locale} kicker={tc("cabinet.kicker")} title={t("title")} backLabel={tc("cabinet.hub.back")}>
      {children}
    </CabinetSectionShell>
  );

  if (!user.lifeEnabledAt) {
    return shell(
      <div className="mx-auto max-w-[640px] space-y-4">
        <p className="text-base">{t("intro.lead")}</p>
        <ul className="list-disc space-y-1 ps-5 text-sm text-muted">
          <li>{t("intro.what1")}</li>
          <li>{t("intro.what2")}</li>
          <li>{t("intro.what3")}</li>
        </ul>
        <p className="text-sm">{t("intro.privacy")}</p>
        <p className="text-sm text-muted">{t("intro.noTracking")}</p>
        <LifeEnable />
      </div>,
    );
  }

  const { tz, named } = lifeTimezone(user.timezone);
  const month = parseMonth(sp.m, new Date(), tz);
  const { events: monthEvents, hidden } = await readLifeMonth(user.id, month, tz);
  const cities = citiesOf(monthEvents);
  const city = typeof sp.city === "string" && cities.includes(sp.city) ? sp.city : null;
  const events = city ? monthEvents.filter((e) => e.city === city) : monthEvents;
  const days = groupByDay(events, tz);
  const path = pathPoints(events);
  const L = intlLocale(locale);
  const monthLabel = new Intl.DateTimeFormat(L, { timeZone: "UTC", month: "long", year: "numeric" }).format(
    new Date(`${month}-15T00:00:00Z`),
  );
  const dayFmt = new Intl.DateTimeFormat(L, { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
  const timeFmt = new Intl.DateTimeFormat(L, { timeZone: tz, hour: "2-digit", minute: "2-digit" });
  const amountFmt = (a: { value: string; currency: string }) => {
    try {
      return new Intl.NumberFormat(L, { style: "currency", currency: a.currency }).format(Number(a.value));
    } catch {
      return `${a.value} ${a.currency}`;
    }
  };
  const href = (m: string, c: string | null) => {
    const q = new URLSearchParams();
    q.set("m", m);
    if (c) q.set("city", c);
    return `/${locale}/cabinet/life?${q.toString()}`;
  };
  const rangeFmt = new Intl.DateTimeFormat(L, { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
  const untilFmt = new Intl.DateTimeFormat(L, { timeZone: tz, day: "numeric", month: "long" });
  const tripRows = await prisma.lifeTrip.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { id: true, title: true, fromDay: true, toDay: true, expiresAt: true, revokedAt: true },
  });
  const now = new Date();
  const trips: TripRow[] = tripRows.map((r) => ({
    id: r.id,
    title: r.title,
    fromDay: r.fromDay,
    toDay: r.toDay,
    state: tripState(r, now),
    untilLabel: untilFmt.format(r.expiresAt),
    rangeLabel:
      r.fromDay === r.toDay
        ? rangeFmt.format(new Date(`${r.fromDay}T12:00:00Z`))
        : `${rangeFmt.format(new Date(`${r.fromDay}T12:00:00Z`))} — ${rangeFmt.format(new Date(`${r.toDay}T12:00:00Z`))}`,
  }));
  const counts = {
    purchase: monthEvents.filter((e) => e.kind === "purchase").length,
    class: monthEvents.filter((e) => e.kind === "class").length,
    places: new Set(monthEvents.filter((e) => e.lat !== null).map((e) => `${e.lat},${e.lon}`)).size,
  };

  const row = (e: LifeEvent, mode: "hide" | "unhide") => (
    <li key={`${e.kind}:${e.refId}`} className="flex gap-3 border-t border-hairline py-3 first:border-t-0">
      <span className="mt-0.5 text-accent">
        <LineIcon name={KIND_ICON[e.kind]} />
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="num text-xs text-muted">{timeFmt.format(e.at)}</span>
          <span className="text-xs font-semibold uppercase tracking-wide text-muted">{t(`kind.${e.kind}`)}</span>
        </div>
        {e.title ? <p className="break-words font-semibold">{e.title}</p> : null}
        {e.detail ? <p className="whitespace-pre-line break-words text-sm text-muted">{e.detail}</p> : null}
        {e.photo ? (
          // eslint-disable-next-line @next/next/no-img-element -- приватный маршрут, оптимизатор Next его не прочтёт
          <img src={e.photo} alt="" loading="lazy" className="max-h-72 w-full rounded-[12px] object-cover" />
        ) : null}
        <p className="break-words text-sm text-muted">
          {[e.place, e.city].filter(Boolean).join(" · ") || (e.lat === null ? t("event.noPlace") : null)}
          {e.amount ? <span className="num ms-2 text-foreground">{amountFmt(e.amount)}</span> : null}
        </p>
        {e.attendance === "unmarked" ? <p className="text-xs text-muted">{t("event.unmarked")}</p> : null}
        <div className="flex flex-wrap gap-2 pt-1">
          {e.href ? (
            <Link href={`/${locale}${e.href}`} className={`${ADMIN_PILL} ${adminChoiceLook(null, false).className}`}>
              {t("event.open")}
            </Link>
          ) : null}
          <LifeEventAction kind={e.kind} refId={e.refId} mode={e.kind === "mark" ? "delete" : mode} />
        </div>
      </div>
    </li>
  );

  return shell(
    <div className="mx-auto max-w-[760px] space-y-6">
      <p className="text-sm text-muted">{t("lead")}</p>

      <Link href={`/${locale}/cabinet/life/recap?m=${month}`} className={`${ADMIN_PILL} ${adminChoiceLook(null, false).className}`}>
        <LineIcon name="star" />
        {t("recap.open")}
      </Link>

      <div className="flex items-center justify-between gap-2">
        <Link href={href(shiftMonth(month, -1), null)} className={`${ADMIN_PILL} ${adminChoiceLook(null, false).className}`}>
          {t("prevMonth")}
        </Link>
        <span className="min-w-0 flex-1 break-words text-center font-semibold first-letter:uppercase">{monthLabel}</span>
        <Link href={href(shiftMonth(month, 1), null)} className={`${ADMIN_PILL} ${adminChoiceLook(null, false).className}`}>
          {t("nextMonth")}
        </Link>
      </div>

      <p className="text-sm">
        {t("summary", { purchases: counts.purchase, classes: counts.class, places: counts.places })}
      </p>

      {cities.length > 1 ? (
        <div className="flex flex-wrap gap-2">
          <Link href={href(month, null)} className={`${ADMIN_PILL} ${adminChoiceLook(null, city === null).className}`}>
            {t("allCities")}
          </Link>
          {cities.map((c) => (
            <Link key={c} href={href(month, c)} className={`${ADMIN_PILL} ${adminChoiceLook(null, city === c).className}`}>
              {c}
            </Link>
          ))}
        </div>
      ) : null}

      {path.length > 0 ? (
        <PlaceMap pins={path} path label={t("mapLabel")} />
      ) : (
        <p className="rounded-[18px] border border-hairline bg-card p-4 text-sm text-muted">{t("noMap")}</p>
      )}

      <LifeMarkForm locale={locale} />

      <LifeTrips locale={locale} trips={trips} today={dayKey(new Date(), tz)} monthStart={`${month}-01`} />

      {days.length === 0 ? (
        <p className="text-sm text-muted">{t("empty")}</p>
      ) : (
        <div className="space-y-4">
          {days.map((d) => (
            <section key={d.day} className="rounded-[18px] border border-hairline bg-card px-4 py-2">
              <h2 className="py-2 text-sm font-semibold first-letter:uppercase">{dayFmt.format(new Date(`${d.day}T12:00:00Z`))}</h2>
              <ul>{d.events.map((e) => row(e, "hide"))}</ul>
            </section>
          ))}
        </div>
      )}

      {!named ? <p className="text-xs text-muted">{t("utcNote")}</p> : null}

      {hidden.length > 0 ? (
        <details className="rounded-[18px] border border-hairline bg-card px-4 py-2">
          <summary className="cursor-pointer py-2 text-sm font-semibold">{t("hiddenTitle", { count: hidden.length })}</summary>
          <ul>{hidden.map((e) => row(e, "unhide"))}</ul>
        </details>
      ) : null}

      <div className="space-y-2 border-t border-hairline pt-6">
        <p className="text-sm text-muted">{t("disable.lead")}</p>
        <LifeDisable />
      </div>
    </div>,
  );
}
