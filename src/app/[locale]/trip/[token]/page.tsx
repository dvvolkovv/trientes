import type { Metadata } from "next";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { PlaceMap } from "@/components/map/place-map";
import { LineIcon } from "@/components/icons/line-icon";
import type { LineIconName } from "@/lib/ui/line-icons";
import { intlLocale } from "@/lib/locales";
import { zonedStartOfDay } from "@/lib/reports/period";
import { dayKey, lifeTimezone } from "@/lib/life/rules";
import { readLifeRange } from "@/lib/life/read";
import { nextDay, publicTripEvents, tripState, tripTokenHash, tripTokenShaped, type PublicTripEvent } from "@/lib/life/trip";

export const dynamic = "force-dynamic";

/** Поездка по ссылке (слайс JL): предъявительская страница, в поиске ей делать нечего. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

const KIND_ICON: Record<PublicTripEvent["kind"], LineIconName> = { purchase: "bag", class: "cal", mark: "pin" };

/** Где — без повторов: название точки часто уже несёт имя продавца или город (приём итогов JI). */
function placeLine(e: PublicTripEvent): string {
  const parts: string[] = [];
  if (e.place && e.place !== e.title) parts.push(e.place);
  if (e.city && !(e.place ?? "").includes(e.city)) parts.push(e.city);
  return parts.join(" · ");
}

export default async function TripPage({ params }: { params: Promise<{ locale: string; token: string }> }) {
  const { locale, token } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("lifeTrip");
  const tl = await getTranslations("life");

  const trip = tripTokenShaped(token)
    ? await prisma.lifeTrip.findUnique({
        where: { tokenHash: tripTokenHash(token) },
        select: {
          title: true,
          fromDay: true,
          toDay: true,
          expiresAt: true,
          revokedAt: true,
          user: { select: { id: true, timezone: true, lifeEnabledAt: true } },
        },
      })
    : null;
  // Выдуманная, отозванная, истёкшая ссылка и выключенная летопись отвечают одинаково:
  // посторонний не должен узнавать, была ли ссылка (правило DH).
  if (!trip || !trip.user.lifeEnabledAt || tripState(trip, new Date()) !== "live") {
    return (
      <main className="mx-auto w-full max-w-[560px] px-4 py-12 text-center">
        <h1 className="text-[22px] font-bold">{t("goneTitle")}</h1>
        <p className="mt-2 text-sm text-muted">{t("gone")}</p>
      </main>
    );
  }

  const { tz } = lifeTimezone(trip.user.timezone);
  const { events: all } = await readLifeRange(
    trip.user.id,
    zonedStartOfDay(trip.fromDay, tz),
    zonedStartOfDay(nextDay(trip.toDay), tz),
  );
  const events = publicTripEvents(all);
  const L = intlLocale(locale);
  const dayFmt = new Intl.DateTimeFormat(L, { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
  const rangeFmt = new Intl.DateTimeFormat(L, { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });
  const day = (d: string) => new Date(`${d}T12:00:00Z`);

  const path: { lat: number; lon: number; label: string }[] = [];
  for (const e of events) {
    if (e.lat === null || e.lon === null) continue;
    const last = path[path.length - 1];
    if (last && last.lat === e.lat && last.lon === e.lon) continue;
    path.push({ lat: e.lat, lon: e.lon, label: e.place ?? e.title });
  }
  const byDay = new Map<string, PublicTripEvent[]>();
  for (const e of events) {
    const k = dayKey(e.at, tz);
    byDay.set(k, [...(byDay.get(k) ?? []), e]);
  }
  const cities = [...new Set(events.map((e) => e.city).filter(Boolean))] as string[];

  return (
    <main className="mx-auto w-full max-w-[760px] space-y-5 overflow-x-clip px-4 py-8 md:px-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t("kicker")}</p>
        <h1 className="break-words text-[24px] font-bold tracking-[-0.02em]">{trip.title}</h1>
        <p className="mt-1 text-sm text-muted">
          {trip.fromDay === trip.toDay
            ? rangeFmt.format(day(trip.fromDay))
            : `${rangeFmt.format(day(trip.fromDay))} — ${rangeFmt.format(day(trip.toDay))}`}
          {cities.length > 0 ? ` · ${cities.join(", ")}` : ""}
        </p>
      </header>

      {path.length > 0 ? <PlaceMap pins={path} path label={tl("mapLabel")} /> : null}

      {events.length === 0 ? (
        <p className="text-sm text-muted">{t("empty")}</p>
      ) : (
        <div className="space-y-4">
          {[...byDay.entries()].map(([d, list]) => (
            <section key={d} className="rounded-[18px] border border-hairline bg-card px-4 py-2">
              <h2 className="py-2 text-sm font-semibold first-letter:uppercase">{dayFmt.format(day(d))}</h2>
              <ul>
                {list.map((e, i) => (
                  <li key={i} className="flex gap-3 border-t border-hairline py-3 first:border-t-0">
                    <span className="mt-0.5 text-accent">
                      <LineIcon name={KIND_ICON[e.kind]} />
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <span className="text-xs font-semibold uppercase tracking-wide text-muted">{t(`kind.${e.kind}`)}</span>
                      {e.title ? <p className="break-words font-semibold">{e.title}</p> : null}
                      {e.note ? <p className="whitespace-pre-line break-words text-sm text-muted">{e.note}</p> : null}
                      {placeLine(e) ? <p className="break-words text-sm text-muted">{placeLine(e)}</p> : null}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <p className="text-xs text-muted">{t("footer")}</p>
    </main>
  );
}
