import Link from "next/link";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { readMyBookings } from "@/lib/classes/read";
import { cancelBookingAllowed, formatSlotTime } from "@/lib/classes/rules";
import { liveAccess, livePlatformLabel, opensMinutesOf } from "@/lib/classes/live";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { CancelBooking } from "@/components/classes/cancel-booking";
import { ShowTicket } from "@/components/classes/show-ticket";

export const dynamic = "force-dynamic";

/**
 * «Мои занятия» — записи человека (слайс DI). Прошедшие видны тоже: это его история, а
 * не очередь дел. Билет выдаётся нажатием: в базе от него только sha256 (правило CK).
 */
export default async function MyClassesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale);
  const t = await getTranslations("classes");
  const rows = await readMyBookings(user.id);
  const now = new Date();

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={t("myBookings.kicker")}
      title={t("myBookings.title")}
      backLabel={t("myBookings.back")}
    >
      {rows.length === 0 ? (
        <p className="rounded-[22px] border border-hairline bg-card p-4 text-sm text-muted">
          {t("myBookings.empty")}
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((row) => {
            const slot = row.slot;
            const when = formatSlotTime(slot, locale);
            const past = slot.startsAt.getTime() <= now.getTime();
            // Ссылка на трансляцию (слайс DZ) попадает в разметку **только** когда окно
            // раскрытия открыто: правило одно (`liveAccess`) на кабинет, билет и прогон
            // напоминаний, и смотрит её здесь сам владелец записи.
            const access = liveAccess(slot, slot.offer, row, now);
            const live = access.state === "not_online" ? null : access;
            const platform = livePlatformLabel(slot.offer.livePlatform, slot.offer.livePlatformCustom);
            const openMin = opensMinutesOf(slot.offer);
            const state =
              row.status === "ATTENDED"
                ? t("ticket.state.attended")
                : row.status === "NO_SHOW"
                  ? t("ticket.state.noShow")
                  : row.status === "CANCELLED"
                    ? row.cancelledBySeller
                      ? t("ticket.state.cancelledBySeller")
                      : t("ticket.state.cancelled")
                    : past
                      ? t("myBookings.past")
                      : t("ticket.state.booked");
            return (
              <li key={row.id} className="rounded-[22px] border border-hairline bg-card p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <Link href={`/${locale}/product/${slot.product.slug}`} className="text-[15px] font-semibold hover:text-accent">
                    {slot.product.name}
                  </Link>
                  <span className="num text-sm">
                    {Number(slot.offer.price)} {slot.offer.currency}
                  </span>
                </div>
                <p className="num mt-1 text-[14px]">
                  {when.day} · {when.time}
                </p>
                <p className="text-[12px] text-muted">{t("inTimezone", { tz: slot.timezone })}</p>
                <p className="mt-2 text-[13px]">
                  {slot.online ? t("online") : (slot.point?.name ?? "—")}
                  {slot.point?.city ? ` · ${slot.point.city}` : ""}
                </p>
                <p className="mt-1 text-[13px] text-muted">
                  <Link href={`/${locale}/companies/${slot.offer.company.id}`} className="hover:text-foreground">
                    {slot.offer.company.displayName}
                  </Link>
                </p>
                <p className="mt-2 text-[13px] font-semibold">{state}</p>
                {live ? (
                  <div className="mt-2 rounded-[14px] border border-hairline p-3">
                    <p className="text-[12px] uppercase tracking-[0.14em] text-muted">
                      {t("live.heading")}
                      {platform ? ` · ${platform}` : ""}
                    </p>
                    {live.state === "open" ? (
                      <a
                        href={live.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 flex h-12 items-center justify-center rounded-md bg-accent px-4 text-sm font-medium text-accent-foreground"
                      >
                        {t("live.join")}
                      </a>
                    ) : (
                      <p className="mt-1 text-[13px] text-muted">{t(`live.state.${live.state}`, { min: openMin })}</p>
                    )}
                  </div>
                ) : null}
                {slot.cancelReason ? (
                  <p className="mt-1 text-[13px] text-muted">{t("ticket.reason", { reason: slot.cancelReason })}</p>
                ) : null}
                {row.status === "BOOKED" && slot.status === "SCHEDULED" ? (
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    <ShowTicket bookingId={row.id} locale={locale} />
                    {cancelBookingAllowed(row, slot, now) ? <CancelBooking bookingId={row.id} /> : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-4 text-[12px] text-muted">{t("payNote")}</p>
    </CabinetSectionShell>
  );
}
