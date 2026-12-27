import Link from "next/link";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { bringWithOf, readMyBookings, readMyWaitlist, readRescheduleTargets } from "@/lib/classes/read";
import { cancelBookingAllowed, cancelCutoffAt, formatSlotTime, isLateCancel } from "@/lib/classes/rules";
import { rescheduleAllowed } from "@/lib/products/warranty";
import { queuePosition } from "@/lib/classes/waitlist";
import { liveAccess, livePlatformLabel, opensMinutesOf } from "@/lib/classes/live";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { CancelBooking } from "@/components/classes/cancel-booking";
import { RescheduleBooking } from "@/components/classes/reschedule-booking";
import { sessionWord } from "@/lib/classes/session-words";
import { sessionKind } from "@/lib/products/kinds";
import { ShowTicket } from "@/components/classes/show-ticket";
import { WaitlistEntryActions } from "@/components/classes/waitlist-entry";
import { MessageStoreButton } from "@/components/customer-messages/message-store-button";
import { WriteInstructor } from "@/components/classes/write-instructor";
import { ShareName } from "@/components/classes/share-name";
import { GiftBox } from "@/components/gifts/gift-box";
import { ShareContacts } from "@/components/classes/share-contacts";
import { PayBooking } from "@/components/classes/pay-booking";
import { paymentState } from "@/lib/classes/payment";
import { nameShareable } from "@/lib/classes/roster";
import { contactState, contactsShareable } from "@/lib/classes/contacts";
import { instructorChatAllowed } from "@/lib/classes/instructor-chat";
import { giftableBooking } from "@/lib/gifts/rules";
import { readOpenGifts } from "@/lib/gifts/read";
import { CARD_ACTION } from "@/lib/company-card-ui";
import { prisma } from "@/lib/prisma";
import { intlLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/**
 * «Мои занятия» — записи человека (слайс DI). Прошедшие видны тоже: это его история, а
 * не очередь дел. Билет выдаётся нажатием: в базе от него только sha256 (правило CK).
 */
export default async function MyClassesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  // Сюда ведёт неудачный путь оплаты при записи (слайс FZ): место за человеком, а слова
  // об отказе он на прежней странице уже не увидел бы — её перерисовал сервер.
  const payFailed = (await searchParams)?.pay === "failed";
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale);
  const t = await getTranslations("classes");
  const [rows, waits] = await Promise.all([readMyBookings(user.id), readMyWaitlist(user.id)]);
  const now = new Date();
  // Живые подарки — одним запросом на всю страницу, а не на карточку (дефект
  // производительности AD).
  const gifts = await readOpenGifts(
    rows.map((r) => r.id),
    [],
    now,
  );
  // Куда можно перенести (слайс EJ): цели читаются **одним** запросом на всю страницу и
  // только у тех записей, которым перенос вообще разрешён — иначе кабинет делал бы
  // запрос на каждую из пятидесяти строк (дефект производительности AD).
  const movable = rows.filter(
    (r) =>
      rescheduleAllowed(r, { id: r.slot.id, startsAt: r.slot.startsAt, offerId: r.slot.offerId, spanCount: r.slot.spanCount }, {
        now,
        late: isLateCancel(r.slot, r.slot.offer.cancelCutoffHours, now),
      }).ok && r.slot.status === "SCHEDULED",
  );
  const targets = await readRescheduleTargets(
    movable.map((r) => ({ id: r.id, slotId: r.slot.id, offerId: r.slot.offerId })),
  );

  // Дверь «написать студии по этому занятию» (слайс FI, решение D1). Своему же магазину
  // снаружи не пишут (правило BQ), поэтому членство читается **одним** запросом на всю
  // страницу, а не запросом на запись (дефект производительности AD). Номер нитки тут не
  // нужен: форма с пометкой открывается и при начатом разговоре — `messageStore` найдёт
  // ту же нитку, а вести человека в неё значило бы потерять предмет разговора.
  const companyIds = [...new Set(rows.map((r) => r.slot.offer.company.id))];
  const memberships = companyIds.length
    ? await prisma.companyMember.findMany({
        where: { userId: user.id, companyId: { in: companyIds } },
        select: { companyId: true },
      })
    : [];
  const memberOf = new Set(memberships.map((m) => m.companyId));

  // Согласие показать студии телефон и почту (слайс GZ). Пара «ученик × предприятие»,
  // поэтому читается **одним** запросом на страницу, а не запросом на запись (AD).
  const shares = companyIds.length
    ? await prisma.studentContactShare.findMany({
        where: { studentUserId: user.id, companyId: { in: companyIds } },
        select: { companyId: true, sharedAt: true, requestedAt: true, revokedAt: true },
      })
    : [];
  const shareBy = new Map(
    shares.map((r) => [r.companyId, { sharedAt: r.sharedAt, requestedAt: r.requestedAt, revokedAt: r.revokedAt }]),
  );

  // Есть ли что показывать преподавателю по согласию (слайс FL): имя читается из своего
  // же профиля — нет его, и переключателя нет вовсе (правило BI).
  const hasName = nameShareable(user);
  // То же самое для контактов: нечего открывать — переключателя нет вовсе.
  const hasContacts = contactsShareable(user);

  // Состояние оплаты считает одно правило на кабинет, билет и рабочий лист студии.
  const payState = (row: {
    status: "BOOKED" | "CANCELLED" | "ATTENDED" | "NO_SHOW";
    payMethod: "CASH" | "ONLINE" | "PASS" | null;
    paidAt: Date | null;
  }) => paymentState(row);

  // Дата словом месяца: короткая запись читается как два разных дня на разных языках
  // (находка GK).
  const stampDate = (at: Date) =>
    new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "long" }).format(at);

  const stamp = (at: Date, tz: string) =>
    new Intl.DateTimeFormat(intlLocale(locale), {
      timeZone: tz,
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(at);

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={t("myBookings.kicker")}
      title={t("myBookings.title")}
      backLabel={t("myBookings.back")}
    >
      {/* Лист ожидания (слайс EA) — своим разделом над записями: здесь ждут ответа, а не
          смотрят историю. Закрытые и прошедшие строки не показываются: это служебное
          состояние очереди, а не история человека. */}
      {waits.length > 0 ? (
        <section className="mb-6">
          <h2 className="mb-3 text-xs uppercase tracking-[0.2em] text-muted">{t("waitlist.heading")}</h2>
          <ul className="flex flex-col gap-3">
            {waits.map((w) => {
              const when = formatSlotTime(w.slot, locale);
              return (
                <li key={w.id} className="rounded-[22px] border border-hairline bg-card p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <Link
                      href={`/${locale}/product/${w.slot.product.slug}`}
                      className="text-[15px] font-semibold hover:text-accent"
                    >
                      {w.slot.product.name}
                    </Link>
                    <span className="num text-sm">
                      {Number(w.slot.offer.price)} {w.slot.offer.currency}
                    </span>
                  </div>
                  <p className="num mt-1 text-[14px]">
                    {when.day} · {when.time}
                  </p>
                  <p className="text-[12px] text-muted">{t("inTimezone", { tz: w.slot.timezone })}</p>
                  <p className="mt-2 text-[13px]">
                    {w.slot.online ? t("online") : (w.slot.point?.name ?? "—")}
                    {w.slot.point?.city ? ` · ${w.slot.point.city}` : ""}
                  </p>
                  <p className="mt-2 text-[13px] font-semibold">
                    {w.status === "OFFERED" && w.holdUntil
                      ? t("waitlist.offered", { until: stamp(w.holdUntil, w.slot.timezone) })
                      : t("waitlist.position", { position: queuePosition(w.slot.waitlist, w.id) ?? 1 })}
                  </p>
                  <div className="mt-3">
                    <WaitlistEntryActions entryId={w.id} offered={w.status === "OFFERED"} locale={locale} />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {payFailed ? (
        <p className="mb-4 rounded-[18px] border border-hairline bg-card p-3 text-[13px] text-down">
          {t("myBookings.payFailed")}
        </p>
      ) : null}
      {rows.length === 0 ? (
        <p className="rounded-[22px] border border-hairline bg-card p-4 text-sm text-muted">
          {t("myBookings.empty")}
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((row, idx) => {
            const slot = row.slot;
            const when = formatSlotTime(slot, locale);
            const past = slot.startsAt.getTime() <= now.getTime();
            // Ссылка на трансляцию (слайс DZ) попадает в разметку **только** когда окно
            // раскрытия открыто: правило одно (`liveAccess`) на кабинет, билет и прогон
            // напоминаний, и смотрит её здесь сам владелец записи.
            const access = liveAccess(slot, slot.offer, row, now);
            const live = access.state === "not_online" ? null : access;
            const platform = livePlatformLabel(slot.offer.livePlatform, slot.offer.livePlatformCustom);
            const bringWith = bringWithOf(slot.product);
            const openMin = opensMinutesOf(slot.offer);
            const w = (key: string) => sessionWord(key, slot.product.kind);
            const state =
              row.status === "ATTENDED"
                ? t("ticket.state.attended")
                : row.status === "NO_SHOW"
                  ? t("ticket.state.noShow")
                  : row.status === "CANCELLED"
                    ? row.cancelledBySeller
                      ? t(w("ticket.state.cancelledBySeller"))
                      : t("ticket.state.cancelled")
                    : past
                      ? t(w("myBookings.past"))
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
                {/* Оплата (слайс FZ) — своей строкой: деньги и приход разные факты, и
                    «записано» ничего не говорит о том, заплачено ли. Строка стоит и когда
                    платить нечего — молчание читалось бы как «платить не нужно» (BN). */}
                {row.status !== "CANCELLED" && payState(row) !== "none" ? (
                  <div className="mt-2 rounded-[14px] border border-hairline p-3">
                    <p className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("pay.heading")}</p>
                    <p className="mt-1 text-[13px]">
                      {t(`pay.state.${payState(row)}`, {
                        amount: row.payAmount === null ? "" : `${Number(row.payAmount)} ${row.payCurrency ?? ""}`,
                      })}
                    </p>
                    {/* Счёт берёт браузер (путь FU): закрыл окно оплаты — кнопка берёт
                        новый черновик к тому же заказу, а место всё это время за ним. */}
                    {payState(row) === "awaiting_online" && !past && slot.status === "SCHEDULED" ? (
                      <PayBooking bookingId={row.id} locale={locale} label={t("pay.payNow")} />
                    ) : null}
                    {row.saleId ? (
                      <Link
                        href={`/${locale}/cabinet/receipts/${row.saleId}`}
                        className="mt-2 inline-block text-[13px] text-accent"
                      >
                        {t("pay.receipt")}
                      </Link>
                    ) : null}
                  </div>
                ) : null}
                {/* Похвала преподавателя (слайс HQ). Её видит сам человек — в этом и
                    смысл отметки; шкалы в ней нет (решение B). */}
                {row.praisedAt ? (
                  <div className="mt-2 rounded-[14px] border border-[rgba(48,182,88,.35)] bg-bg-tint p-3">
                    <p className="text-[13px] font-semibold text-up">{t("praise.got")}</p>
                    {row.praiseNote ? <p className="mt-1 text-[13px]">{row.praiseNote}</p> : null}
                  </div>
                ) : null}
                {/* Домашнее задание (слайс HS) — **строкой-указателем**: текст, фото и
                    отметка живут в нитке, и второй экран задания означал бы два места
                    одного факта (правило CV, приём указателя BM). */}
                {row.homeworkTasks.length > 0 ? (
                  <div className="mt-2 rounded-[14px] border border-hairline p-3">
                    {/* Заголовка тут нет: строка ниже начинается тем же словом, и второе
                        название одного факта читается как сбой (правило CV). */}
                    <p className="num text-[13px]">
                      {t("homework.pointer", {
                        count: row.homeworkTasks.length,
                        done: row.homeworkTasks.filter((h) => h.doneAt !== null).length,
                      })}
                    </p>
                    {row.homeworkTasks[0]?.message?.threadId ? (
                      <Link
                        href={`/${locale}/cabinet/pro-chats/${row.homeworkTasks[0].message.threadId}`}
                        className="mt-2 inline-block text-[13px] text-accent"
                      >
                        {t("homework.open")}
                      </Link>
                    ) : null}
                  </div>
                ) : null}
                {/* Кто ведёт занятие. Имя названо двумя согласиями (DD) — до слайса FK
                    кабинет его не показывал вовсе, и человек не знал, к кому идёт. */}
                {row.instructor ? (
                  <p className="mt-1 text-[13px]">
                    {t("teacher")}{" "}
                    {row.instructor.username ? (
                      <Link href={`/${locale}/pro/${row.instructor.username}`} className="text-accent">
                        {row.instructor.name}
                      </Link>
                    ) : (
                      row.instructor.name
                    )}
                  </p>
                ) : null}
                {/* Согласие показать имя тем, кто ведёт занятие (слайс FL, решение B2).
                    Отзывается всегда: это данные человека, и имя читается на момент
                    показа — отзыв действует тем же запросом. У отменённой записи
                    переключателя нет: списку группы её имя ни к чему. */}
                {row.status !== "CANCELLED" ? (
                  <>
                    <ShareName
                      bookingId={row.id}
                      shared={row.nameSharedAt !== null}
                      hasName={hasName}
                      locale={locale}
                      session={sessionKind(slot.product.kind)}
                    />
                    {/* Контакты — согласие **студии**, а не записи (слайс GZ): отзыв
                        один и действует сразу у всех её занятий. Поэтому переключатель
                        стоит у **первой** записи этой студии, а не у каждой: три кнопки
                        об одном читались бы как три разных согласия (правило CV). */}
                    {rows.findIndex(
                      (r) => r.status !== "CANCELLED" && r.slot.offer.company.id === slot.offer.company.id,
                    ) === idx ? (
                    <ShareContacts
                      companyId={slot.offer.company.id}
                      companyName={slot.offer.company.displayName}
                      state={contactState(shareBy.get(slot.offer.company.id) ?? null)}
                      hasContacts={hasContacts}
                      locale={locale}
                    />
                    ) : null}
                  </>
                ) : null}
                {/* «Что взять с собой» (слайс FI): поле шаблона занятия заполнено
                    продавцом с DG, и до слайса человек искал его на странице паспорта —
                    то есть собирался на занятие, читая цену и время. */}
                {bringWith ? (
                  <p className="mt-2 text-[13px]">{t("bringWith", { value: bringWith })}</p>
                ) : null}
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
                {/* Что продавец обещает, когда занятие отменил **он** (ТЗ WPP 12.6, слайс
                    EJ). Читает это тот, у кого занятие сняли, поэтому строка стоит рядом с
                    причиной отмены, а не в правилах для отменяющего покупателя. */}
                {row.status === "CANCELLED" && row.cancelledBySeller && slot.offer.providerCancelTerms ? (
                  <div className="mt-2 rounded-[14px] border border-hairline p-3">
                    <p className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("providerCancel.heading")}</p>
                    <p className="mt-1 whitespace-pre-line text-[13px]">{slot.offer.providerCancelTerms}</p>
                  </div>
                ) : null}
                {/* Перенос записи (слайс EJ): запись, билет и посещение абонемента те же,
                    меняется занятие. Только пока отмена своевременна и только один раз. */}
                {row.movedFromSlotId ? (
                  <p className="mt-1 text-[12.5px] text-muted">{t(w("myBookings.wasMoved"))}</p>
                ) : null}
                {/* Кнопки переноса нет, а почему — сказано словами: исчезнувшее действие
                    без объяснения читается как «ничего не произошло» (дефект, который
                    живой прогон BG нашёл у погасшей кнопки рассылки). */}
                {row.status === "BOOKED" && slot.status === "SCHEDULED" && slot.spanCount > 1 ? (
                  <p className="mt-1 text-[12.5px] text-muted">{t("myBookings.spanNoMove", { count: slot.spanCount })}</p>
                ) : null}
                {row.status === "BOOKED" &&
                slot.status === "SCHEDULED" &&
                slot.spanCount <= 1 &&
                !row.movedFromSlotId &&
                !targets.has(row.id) &&
                isLateCancel(slot, slot.offer.cancelCutoffHours, now) ? (
                  <p className="mt-1 text-[12.5px] text-muted">{t("myBookings.rescheduleTooLate")}</p>
                ) : null}
                {/* Отмена записи (слайс EA): до срока — своевременная, после — поздняя, и
                    сказано это **до** нажатия. Отменить можно всегда до начала: решение DI
                    («мёртвое место хуже освободившегося») тут сохранено. */}
                {row.status === "CANCELLED" && row.lateCancel ? (
                  <p className="mt-1 text-[12.5px] text-muted">{t("cancel.wasLate")}</p>
                ) : null}
                {row.status === "BOOKED" && slot.status === "SCHEDULED" ? (
                  <>
                    {slot.offer.cancelCutoffHours ? (
                      <p className="mt-2 text-[12.5px] text-muted">
                        {isLateCancel(slot, slot.offer.cancelCutoffHours, now)
                          ? t("cancel.lateNow")
                          : t("cancel.freeUntil", {
                              at: stamp(cancelCutoffAt(slot, slot.offer.cancelCutoffHours) ?? slot.startsAt, slot.timezone),
                            })}
                      </p>
                    ) : null}
                    {slot.offer.cancelPolicy ? (
                      <p className="mt-1 whitespace-pre-line text-[12.5px]">{slot.offer.cancelPolicy}</p>
                    ) : null}
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      <ShowTicket bookingId={row.id} locale={locale} />
                      {/* Календарь (слайс FI). Ссылки на билет и на трансляцию в файле
                          нет: билет — предъявитель, а файл уезжает в чужую службу. */}
                      <a href={`/api/my-classes/ics?booking=${row.id}`} className={CARD_ACTION}>
                        {t("ics.one")}
                      </a>
                      {cancelBookingAllowed(row, slot, now) ? <CancelBooking bookingId={row.id} /> : null}
                      {/* Письмо студии **по этому занятию** (решение D1 разбора): нитка со
                          студией уже есть, и до слайса она не знала, о каком занятии речь. */}
                      <MessageStoreButton
                        companyId={slot.offer.company.id}
                        locale={locale}
                        signedIn
                        threadId={null}
                        isMember={memberOf.has(slot.offer.company.id)}
                        primary={false}
                        classSlotId={slot.id}
                        label={t("askStudio")}
                      />
                    </div>
                    {/* Подарок (слайс HR): правило одно на экран и на действие — экран без
                        серверной проверки не защита (дыра BA), а действие без экрана
                        оставляет человека перед кнопкой, которая молча отказывает (BG). */}
                    <div className="mt-2">
                      {(() => {
                        const open = gifts.get(row.id) ?? null;
                        const allowed = giftableBooking(
                          {
                            status: row.status,
                            slotStartsAt: slot.startsAt,
                            // Ветка выше уже требует живого занятия и живой записи.
                            slotCancelled: false,
                            markedAt: row.markedAt,
                            coveredByPass: row.passVisit.length > 0,
                          },
                          now,
                        );
                        return (
                          <GiftBox
                            kind="CLASS_BOOKING"
                            subjectId={row.id}
                            locale={locale}
                            view={{
                              open: open
                                ? {
                                    id: open.id,
                                    recipient: open.recipientUsername
                                      ? `@${open.recipientUsername}`
                                      : open.recipientEmail,
                                    expiresAt: stampDate(open.expiresAt),
                                  }
                                : null,
                              blocked: allowed.ok ? null : allowed.reason,
                            }}
                          />
                        );
                      })()}
                    </div>
                    {targets.has(row.id) ? (
                      <div className="mt-2">
                        <RescheduleBooking
                          bookingId={row.id}
                          session={sessionKind(slot.product.kind)}
                          options={(targets.get(row.id) ?? []).map((o) => {
                            const at = formatSlotTime({ ...o }, locale);
                            return { id: o.id, label: `${at.day} · ${at.time}` };
                          })}
                        />
                      </div>
                    ) : null}
                  </>
                ) : null}
                {/* Личная нитка с преподавателем (слайс FK, решение D2). Дверь открывают
                    запись и названное имя; окно закрывается через 30 дней после занятия,
                    и уже начатый разговор это правило не трогает (`postProReply`). */}
                {row.instructor && instructorChatAllowed(row, slot, { named: true, now }).ok ? (
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    <WriteInstructor
                      bookingId={row.id}
                      instructorName={row.instructor.name}
                      locale={locale}
                    />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {rows.some((r) => r.status === "BOOKED" && r.slot.status === "SCHEDULED" && r.slot.startsAt > now) ? (
        <a href="/api/my-classes/ics" className={`${CARD_ACTION} mt-4`}>
          {t("ics.all")}
        </a>
      ) : null}
      {rows.every((r) => payState(r) === "none") ? (
        <p className="mt-4 text-[12px] text-muted">{t("payNote")}</p>
      ) : null}
    </CabinetSectionShell>
  );
}
