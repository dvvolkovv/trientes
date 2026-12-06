import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById, canEditSection } from "@/lib/business";
import { pointScopeAllows } from "@/lib/company-team/permissions";
import { readSlotForCabinet } from "@/lib/classes/read";
import { canMarkAttendance, formatSlotTime, seatsLeft, slotCancellable, slotManagedBy } from "@/lib/classes/rules";
import { queuePosition } from "@/lib/classes/waitlist";
import { liveUrlOf } from "@/lib/classes/live";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { CancelSlot } from "@/components/classes/cancel-slot";
import { MarkAttendance } from "@/components/classes/mark-attendance";

export const dynamic = "force-dynamic";

/** Занятие: кто записан, отметка прихода, отмена с причиной. */
export default async function ClassSlotPage({
  params,
}: {
  params: Promise<{ locale: string; id: string; slotId: string }>;
}) {
  const { locale, id, slotId } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetClasses");
  const { userId, company, permissions, pointScope } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();

  const slot = await readSlotForCabinet(slotId);
  if (!slot || slot.companyId !== company.id) notFound();
  const canEdit = canEditSection(permissions, "classes");
  // Своё ведёт назначенный инструктор без права вовсе; чужой слот ему не виден (BF).
  if (!slotManagedBy(slot, { userId, canEdit })) notFound();
  if (!pointScopeAllows(pointScope, slot.point?.id ?? null)) notFound();

  const when = formatSlotTime(slot, locale);
  const now = new Date();
  const base = `/${locale}/cabinet/companies/${company.id}`;

  return (
    <main className="mx-auto max-w-[760px] px-4 py-10 md:px-12">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <nav className="mb-6 text-xs text-muted">
        <Link href={`${base}/classes`} className="hover:text-foreground">
          {t("title")}
        </Link>
        <span className="mx-2">/</span>
        <span className="num">{when.day}</span>
      </nav>

      <header className="mb-6">
        <h1 className="num mb-1 text-[26px] font-bold tracking-[-0.02em]">
          {when.day} · {when.time}
        </h1>
        <p className="text-sm text-muted">{t("inTimezone", { tz: slot.timezone })}</p>
        <p className="mt-2 text-sm">
          <Link href={`/${locale}/product/${slot.product.slug}`} className="hover:text-accent">
            {slot.product.name}
          </Link>
        </p>
        <p className="text-[13px] text-muted">
          {slot.online ? t("online") : (slot.point?.name ?? "—")}
          {slot.instructor ? ` · ${slot.instructor.username ?? slot.instructor.name ?? ""}` : ""}
        </p>
        <p className="num mt-2 text-[13px]">
          {slot.status === "CANCELLED"
            ? t("cancelled")
            : slot.capacity === null
              ? t("seatsUnlimited", { booked: slot.bookedSeats })
              : t("seats", { booked: slot.bookedSeats, capacity: slot.capacity, left: seatsLeft(slot) ?? 0 })}
        </p>
        {slot.cancelReason ? (
          <p className="mt-1 text-[13px] text-muted">{t("cancelSlot.reasonShown", { reason: slot.cancelReason })}</p>
        ) : null}
        {/* Продавцу ссылка видна всегда: он её и завёл. Своя ссылка занятия сильнее
            постоянной комнаты предложения (слайс DZ). */}
        {slot.online ? (
          <p className="mt-2 break-all text-[12.5px] text-muted">
            {liveUrlOf(slot, slot.offer)
              ? t("liveUrlShown", { url: liveUrlOf(slot, slot.offer) ?? "" })
              : t("liveUrlMissing")}
          </p>
        ) : null}
        {slot.note ? <p className="mt-2 whitespace-pre-line text-[13px]">{slot.note}</p> : null}
      </header>

      <section className="mb-8">
        <h2 className="mb-3 text-xs uppercase tracking-[0.2em] text-muted">{t("bookingsHeading")}</h2>
        {slot.bookings.length === 0 ? (
          <p className="text-sm text-muted">{t("noBookings")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {slot.bookings.map((b) => (
              <li key={b.id} className="rounded-[18px] border border-hairline bg-card p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="num text-sm font-semibold">
                    @{b.user.username ?? b.user.name ?? "—"}
                  </span>
                  <span className="text-[13px]">
                    {b.status === "ATTENDED"
                      ? t("state.attended")
                      : b.status === "NO_SHOW"
                        ? t("state.noShow")
                        : b.status === "CANCELLED"
                          ? b.cancelledBySeller
                            ? t("state.cancelledBySeller")
                            : t("state.cancelled")
                          : t("state.booked")}
                  </span>
                </div>
                {b.status === "CANCELLED" && b.lateCancel ? (
                  <p className="mt-1 text-[12.5px] text-muted">{t("lateCancel")}</p>
                ) : null}
                {canMarkAttendance(b, slot, now) ? (
                  <div className="mt-2">
                    <MarkAttendance bookingId={b.id} current={b.status} />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Очередь на место (слайс EA): продавцу видно, сколько людей ждёт и кто именно —
          `@именами входа`, как записавшиеся (наружу человек виден именем входа, BT). */}
      {slot.waitlist.length > 0 ? (
        <section className="mb-8">
          <h2 className="mb-3 text-xs uppercase tracking-[0.2em] text-muted">
            {t("waitlistHeading", { count: slot.waitlist.length })}
          </h2>
          <ul className="flex flex-col gap-2">
            {slot.waitlist.map((w) => (
              <li key={w.id} className="rounded-[18px] border border-hairline bg-card p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="num text-sm font-semibold">@{w.user.username ?? w.user.name ?? "—"}</span>
                  <span className="text-[13px]">
                    {w.status === "OFFERED"
                      ? t("waitlistOffered")
                      : t("waitlistPosition", { position: queuePosition(slot.waitlist, w.id) ?? 1 })}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {slot.status === "SCHEDULED" ? (
        <section className="rounded-[22px] border border-hairline bg-card p-4">
          <h2 className="mb-3 text-xs uppercase tracking-[0.2em] text-muted">{t("cancelSlot.heading")}</h2>
          {/* Начавшееся занятие не отменяется: кнопка-обманка хуже её отсутствия
              (правило BI), поэтому вместо неё стоят слова. */}
          {slotCancellable(slot, now) ? (
            <>
              <p className="mb-3 text-[13px] text-muted">{t("cancelSlot.hint")}</p>
              <CancelSlot slotId={slot.id} />
            </>
          ) : (
            <p className="text-[13px] text-muted">{t("cancelSlot.started")}</p>
          )}
        </section>
      ) : null}
    </main>
  );
}
