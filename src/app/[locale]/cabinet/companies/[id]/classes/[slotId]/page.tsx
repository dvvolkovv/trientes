import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById, canEditSection } from "@/lib/business";
import { pointScopeAllows } from "@/lib/company-team/permissions";
import { readRosterExtras, readSlotForCabinet } from "@/lib/classes/read";
import { rosterIdentity } from "@/lib/classes/roster";
import { instructorToStudentAllowed } from "@/lib/classes/instructor-chat";
import { StudentNote } from "@/components/classes/student-note";
import { WriteStudent } from "@/components/classes/write-student";
import { canMarkAttendance, formatSlotTime, seatsLeft, slotCancellable, slotManagedBy } from "@/lib/classes/rules";
import { queuePosition } from "@/lib/classes/waitlist";
import { liveUrlOf } from "@/lib/classes/live";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { CancelSlot } from "@/components/classes/cancel-slot";
import { MarkAttendance } from "@/components/classes/mark-attendance";
import { AcceptCash } from "@/components/classes/accept-cash";
import { cashAcceptAllowed, paymentState } from "@/lib/classes/payment";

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
  /** Право кассы (CK): наличные принимает и носитель `sales`, и инструктор занятия. */
  const canSell = canEditSection(permissions, "sales");
  // Своё ведёт назначенный инструктор без права вовсе; чужой слот ему не виден (BF).
  if (!slotManagedBy(slot, { userId, canEdit })) notFound();
  if (!pointScopeAllows(pointScope, slot.point?.id ?? null)) notFound();

  const when = formatSlotTime(slot, locale);
  // Сводка оплат: считается по живым записям того же списка — у числа один автор.
  const live = slot.bookings.filter((b) => b.status !== "CANCELLED");
  const money = {
    total: live.length,
    paid: live.filter((b) => paymentState(b) === "paid_cash" || paymentState(b) === "paid_online").length,
    awaiting: live.filter((b) => paymentState(b) === "awaiting_cash" || paymentState(b) === "awaiting_online").length,
    pass: live.filter((b) => paymentState(b) === "pass").length,
  };
  const now = new Date();
  const base = `/${locale}/cabinet/companies/${company.id}`;
  // Рабочий лист (слайс FL): сколько занятий человек уже посетил и что студия о нём
  // записала — **одним запросом на страницу**, а не запросом на строку (дефект AD).
  const extras = await readRosterExtras({
    companyId: company.id,
    slotId: slot.id,
    userIds: slot.bookings.map((b) => b.user.id),
  });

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
        {/* Сводка по деньгам (слайс FZ): администратор видит её **до** занятия, а не
            узнаёт у двери. Числа считаются по тем же записям, что ниже, — второго
            источника не заводим. */}
        {money.total > 0 ? (
          <p className="num mt-1 text-[13px]">
            {t("pay.summary", { paid: money.paid, awaiting: money.awaiting, pass: money.pass })}
          </p>
        ) : null}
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
            {slot.bookings.map((b) => {
              // Имя — только по согласию этой записи и только пока согласие живо
              // (слайс FL): читается на момент показа, снимка имени мы не делаем.
              const who = rosterIdentity(b);
              const visits = extras.visits.get(b.user.id) ?? 0;
              const note = extras.notes.get(b.user.id) ?? null;
              const canWrite = instructorToStudentAllowed(b, slot, { userId, now }).ok;
              return (
              <li key={b.id} className="rounded-[18px] border border-hairline bg-card p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className={`text-sm font-semibold${who.named ? "" : " num"}`}>{who.label}</span>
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
                {/* Имя названо по согласию — сказано словами: преподаватель должен
                    понимать, почему у одного человека имя, а у другого `@логин`. */}
                {who.named ? (
                  <p className="num mt-1 text-[11.5px] text-muted">@{b.user.username ?? "—"} · {t("nameShared")}</p>
                ) : null}
                {/* Сколько занятий этого предприятия человек уже посетил. Без порядковых
                    числительных: «12-е занятие» не согласуется ни в одном языке, а
                    ICU-множественное прогон переводов не осиливает (находки BD, BQ, BX). */}
                <p className="mt-1 text-[12.5px] text-muted">
                  {visits > 0 ? t("visits", { count: visits }) : t("firstTime")}
                  {b.passVisit.length > 0 ? ` · ${t("byPass")}` : ""}
                </p>
                {/* Оплата (слайс FZ) — своей строкой у каждого: до слайса продавец узнавал
                    о деньгах у двери, а не до занятия. */}
                {paymentState(b) !== "none" ? (
                  <p className="mt-1 text-[12.5px]">
                    {t(`pay.staff.${paymentState(b)}`, {
                      amount: b.payAmount === null ? "" : `${Number(b.payAmount)} ${b.payCurrency ?? ""}`,
                    })}
                  </p>
                ) : null}
                {/* «Принял наличные»: правило одно (`cashAcceptAllowed`) на экран и на
                    действие — вторая копия в браузере разошлась бы с первой (BF). */}
                {cashAcceptAllowed(b, { status: slot.status === "SCHEDULED" ? "SCHEDULED" : "CANCELLED" }, {
                  canSell,
                  managesSlot: slotManagedBy(slot, { userId, canEdit }),
                }).ok ? (
                  <div className="mt-2">
                    <AcceptCash
                      bookingId={b.id}
                      amountLabel={b.payAmount === null ? "" : `${Number(b.payAmount)} ${b.payCurrency ?? ""}`}
                    />
                  </div>
                ) : null}
                {b.status === "CANCELLED" && b.lateCancel ? (
                  <p className="mt-1 text-[12.5px] text-muted">{t("lateCancel")}</p>
                ) : null}
                {canMarkAttendance(b, slot, now) ? (
                  <div className="mt-2">
                    <MarkAttendance bookingId={b.id} current={b.status} />
                  </div>
                ) : null}
                {/* Приватная заметка студии: правит тот, кто ведёт занятие, — тот же
                    гейт, что у отметки прихода. */}
                <StudentNote slotId={slot.id} studentUserId={b.user.id} note={note} />
                {/* «Написать» — только назначенному инструктору: личная нитка это
                    разговор двух людей, а у студии своя дверь (нитка с магазином BQ). */}
                {canWrite ? <WriteStudent bookingId={b.id} locale={locale} /> : null}
              </li>
              );
            })}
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
