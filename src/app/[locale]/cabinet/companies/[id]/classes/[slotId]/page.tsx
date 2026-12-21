import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById, canEditSection } from "@/lib/business";
import { pointScopeAllows } from "@/lib/company-team/permissions";
import { countHomeworkToday, readRosterExtras, readSlotForCabinet, readSlotHomework } from "@/lib/classes/read";
import { homeworkQuotaLeft } from "@/lib/classes/homework";
import { rosterIdentity } from "@/lib/classes/roster";
import { instructorToStudentAllowed } from "@/lib/classes/instructor-chat";
import { RosterBoard } from "@/components/classes/roster-board";
import { canMarkAttendance, formatSlotTime, seatsLeft, slotCancellable, slotManagedBy } from "@/lib/classes/rules";
import { buildRosterRows } from "@/lib/classes/roster-view";
import { GROUP_MESSAGE_GAP_MS } from "@/lib/classes/roster-actions";
import { queuePosition } from "@/lib/classes/waitlist";
import { liveUrlOf } from "@/lib/classes/live";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { CancelSlot } from "@/components/classes/cancel-slot";
import { MarkAttendance } from "@/components/classes/mark-attendance";
import { AcceptCash } from "@/components/classes/accept-cash";
import { ScanTicketButton } from "@/components/classes/scan-ticket";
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
  // Домашние задания (слайс HS): список с отметками и остаток суточной квоты — оба
  // одним запросом на страницу, а не запросом на задание (дефект AD).
  const [homework, homeworkToday] = await Promise.all([
    readSlotHomework(slot.id),
    countHomeworkToday(slot.id),
  ]);
  const manages = slotManagedBy(slot, { userId, canEdit });
  const rows = buildRosterRows({
    bookings: slot.bookings,
    extras,
    now,
    can: (b) => ({
      mark: canMarkAttendance(b, slot, now),
      cash: cashAcceptAllowed(
        b,
        { status: slot.status === "SCHEDULED" ? "SCHEDULED" : "CANCELLED" },
        { canSell, managesSlot: manages },
      ).ok,
      write: instructorToStudentAllowed(b, slot, { userId, now }).ok,
    }),
  });
  // Потолок рассылки — одна в сутки на занятие (слайс GZ): кнопка гаснет со словами,
  // а не молча (правило BG).
  const groupBlocked = Boolean(
    slot.groupMessageAt && now.getTime() - slot.groupMessageAt.getTime() < GROUP_MESSAGE_GAP_MS,
  );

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

      {/* Скан билета у двери (слайс HP, ТЗ «путь тренера»): одна большая кнопка там, где
          человек и работает, — в самом занятии. Дверь к состоянию не вторая: оплаченный
          билет отмечается тем же правилом, наличные принимает та же кнопка FZ. */}
      {slot.status === "SCHEDULED" && manages ? (
        <section className="mb-6 rounded-[22px] border border-hairline bg-card p-4">
          <h2 className="mb-3 text-xs uppercase tracking-[0.2em] text-muted">{t("scan.heading")}</h2>
          <ScanTicketButton slotId={slot.id} locale={locale} />
          <p className="mt-2 text-[12.5px] text-muted">{t("scan.hintCabinet")}</p>
        </section>
      ) : null}

      {/* Рабочий лист группы (слайс GZ): карточки с аватаром, лист человека и работа
          пачкой. Строки и права считает сервер — второй автор правил в браузере
          разошёлся бы с первым (правило BI). */}
      <section className="mb-8">
        <RosterBoard
          slotId={slot.id}
          rows={rows}
          groupSendBlocked={groupBlocked}
          homeworkQuotaLeft={homeworkQuotaLeft(homeworkToday)}
          locale={locale}
        />
      </section>

      {/* Домашние задания этого занятия (слайс HS). Задание не правится и не
          отменяется — ошибку исправляют новым (дословно правило BP о сообщении), поэтому
          кнопок у строки нет: здесь видно, что задано и кто отметил «сделано». */}
      {homework.length > 0 ? (
        <section className="mb-8">
          <h2 className="mb-3 text-xs uppercase tracking-[0.2em] text-muted">{t("homework.heading")}</h2>
          <ul className="flex flex-col gap-2">
            {homework.map((h) => (
              <li key={h.view.id} className="rounded-[18px] border border-hairline bg-card p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-[13px] font-semibold">
                    {h.view.toGroup ? t("homework.toGroup") : t("homework.toOne")}
                  </span>
                  <span className="num text-[13px]">{t("homework.doneOf", { done: h.done, total: h.total })}</span>
                </div>
                <p className="mt-2 whitespace-pre-line text-[13px]">{h.view.body}</p>
                {h.view.linkUrl ? (
                  <a
                    href={h.view.linkUrl}
                    target="_blank"
                    rel="nofollow noopener noreferrer"
                    className="mt-2 inline-block break-all text-[13px] text-accent"
                  >
                    {h.view.linkUrl}
                  </a>
                ) : null}
                {h.view.photos.length > 0 ? (
                  <p className="num mt-2 text-[12.5px] text-muted">
                    {t("homework.photos", { count: h.view.photos.length })}
                  </p>
                ) : null}
                {/* Знак без слов не читается (правило AI): «✓» и «—» рядом с логином
                    были загадкой, а «Выполнил(а)» обязывает к роду (правило DI/DV) —
                    поэтому чип с логином и коротким словом состояния. */}
                <p className="mt-2 flex flex-wrap gap-1.5">
                  {h.rows.map((r) => (
                    <span
                      key={r.login}
                      className={`num rounded-full border px-2 py-0.5 text-[12px] ${
                        !r.delivered
                          ? "border-down/50 text-down"
                          : r.done
                            ? "border-up/50 text-up"
                            : "border-hairline text-muted"
                      }`}
                    >
                      {r.login} ·{" "}
                      {!r.delivered
                        ? t("homework.chipUndelivered")
                        : r.done
                          ? t("homework.chipDone")
                          : t("homework.chipWaiting")}
                    </span>
                  ))}
                </p>
                {h.rows.some((r) => !r.delivered) ? (
                  <p className="mt-1 text-[12px] text-muted">{t("homework.undeliveredHint")}</p>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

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
