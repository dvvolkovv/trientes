import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { MessageStoreButton } from "@/components/customer-messages/message-store-button";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { readProductSchedule } from "@/lib/classes/read";
import { cancelCutoffAt, formatSlotTime, isLateCancel, MAX_USER_FUTURE_BOOKINGS } from "@/lib/classes/rules";
import { queuePosition, waitlistAllowed } from "@/lib/classes/waitlist";
import { BookSlotButton } from "@/components/classes/book-button";
import { WaitlistButton } from "@/components/classes/waitlist-button";
import { WaitlistEntryActions } from "@/components/classes/waitlist-entry";
import { readUsablePassesForProduct } from "@/lib/passes/read";
import { nameShareable } from "@/lib/classes/roster";
import { intlLocale } from "@/lib/locales";
import { weekSummary } from "@/lib/classes/time-blocks";

/** Сколько сеансов читаем у услуги (JF): по восемь в день — это неделя-полторы вперёд. */
const SESSION_SLOTS_READ = 80;

/**
 * Раздел «Расписание и запись» на паспорте занятия (слайс DI, ТЗ WPP 11).
 *
 * Отдельный раздел, а не строка в «где взять»: там названа цена и место продавца, а
 * здесь — когда это ведут и сколько осталось мест. Для занятия расписание и есть
 * наличие (ТЗ 7), поэтому пустое расписание говорит это словами, а не прячется: «нет
 * опубликованных занятий» — честный ответ, а молчание читалось бы как «тут ничего нет».
 */
/** Час удержания и час «бесплатно до» — в поясе занятия: оно происходит там (разбор BN). */
function freeUntilLabel(at: Date | null, timezone: string, locale: string): string {
  if (!at) return "—";
  const fmt = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: timezone,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return fmt.format(at);
}

/** Конец записи для подписи длины (слайс JM): только часы, в поясе места. */
function hourLabel(at: Date, timezone: string, locale: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { timeZone: timezone, hour: "2-digit", minute: "2-digit", hour12: false }).format(at);
}

export async function ClassSchedule({
  productId,
  slug,
  locale,
  sellerCompanyId = null,
  sellerThreadId = null,
  isSellerMember = false,
  sessions = false,
}: {
  productId: string;
  slug: string;
  locale: string;
  /**
   * Продавец занятия (слайс FV). Нужен **пустому** расписанию: кнопки «Записаться» у
   * такого паспорта нет вовсе, и вместо неё человек должен иметь возможность спросить
   * студию — иначе страница просто говорит «занятий нет» и заканчивается.
   */
  sellerCompanyId?: string | null;
  sellerThreadId?: string | null;
  isSellerMember?: boolean;
  /**
   * Время приёма услуги или аренды (слайс JF): сеансы по одному месту идут встык. Неделя
   * склеивается в окно приёма, а в списке остаются только свободные сеансы и свои —
   * занятый сеанс человеку не нужен, «мест нет» тридцать раз подряд это шум.
   */
  sessions?: boolean;
}) {
  const t = await getTranslations("classes");
  const { slots: allSlots, more } = await readProductSchedule(productId, sessions ? SESSION_SLOTS_READ : undefined);
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;

  // Свои записи и общее число будущих — одним запросом на весь раздел, а не на строку.
  const [mine, futureCount, myWaits, waitCount] = userId
    ? await Promise.all([
        prisma.classBooking.findMany({
          where: { userId, slotId: { in: allSlots.map((s) => s.id) }, status: { not: "CANCELLED" } },
          select: { slotId: true },
        }),
        prisma.classBooking.count({
          where: { userId, status: "BOOKED", slot: { startsAt: { gt: new Date() }, status: "SCHEDULED" } },
        }),
        // Мои строки очереди (слайс EA) — одним запросом на раздел, а не на строку
        // (дефект производительности AD).
        prisma.classWaitlist.findMany({
          where: {
            userId,
            slotId: { in: allSlots.map((s) => s.id) },
            status: { in: ["WAITING", "OFFERED"] },
          },
          select: {
            id: true,
            slotId: true,
            status: true,
            holdUntil: true,
            slot: {
              select: {
                waitlist: {
                  where: { status: { in: ["WAITING", "OFFERED"] } },
                  select: { id: true, status: true, createdAt: true },
                },
              },
            },
          },
        }),
        prisma.classWaitlist.count({
          where: {
            userId,
            status: { in: ["WAITING", "OFFERED"] },
            slot: { status: "SCHEDULED", startsAt: { gt: new Date() } },
          },
        }),
      ])
    : [[], 0, [], 0];
  const booked = new Set(mine.map((b) => b.slotId));
  const slots = sessions
    ? allSlots.filter((s) => booked.has(s.id) || s.seatsLeft === null || s.seatsLeft > 0)
    : allSlots;
  const waitOf = new Map(myWaits.map((w) => [w.slotId, w]));

  // Годные абонементы человека на это занятие (слайс DJ, ТЗ 11 «оплачивает или списывает
  // с абонемента»). Читаются один раз на раздел: предприятие у слотов одного предложения
  // одно, и запрос на строку был бы тем же дефектом, что в AD.
  const companyId = allSlots[0]?.companyId ?? null;
  const passes =
    userId && companyId
      ? await readUsablePassesForProduct({ userId, companyId, productId })
      : [];
  // Есть ли что показать преподавателю по согласию (слайс FL): нет имени в профиле —
  // галочки нет вовсе, и это читается один раз на раздел, а не на строку.
  const me = userId
    ? await prisma.user.findUnique({
        where: { id: userId },
        select: { firstName: true, lastName: true, name: true },
      })
    : null;
  // Согласие «показать имя тому, кто ведёт занятие» (FL) — про группу и преподавателя; у
  // сеанса по одному человеку его нет: мастер и так получит запись (JF).
  const canShareName = me && !sessions ? nameShareable(me) : false;
  const passOptions = passes.map((p) => ({
    id: p.id,
    label:
      p.totalVisits === null
        ? `#${p.number} ${p.productName}`
        : `#${p.number} ${p.productName} · ${p.visitsLeft}`,
  }));

  // Неделя одной строкой (слайс IY): «Пн–Пт 18:30–19:30 · Сб–Вс 10:00–11:30» — так
  // студия задаёт время и так его ищет глазами ученик, а не листая тридцать дат.
  const tw = await getTranslations("cabinetClasses");
  const week = weekSummary(allSlots, { mergeTouching: sessions });
  const dayName = (d: string) => tw(`weekday.${d}` as never);

  return (
    <>
      {week.length > 0 ? (
        <div className="mb-3 rounded-[18px] border border-hairline bg-card p-4">
          <p className="mb-2 text-[11px] uppercase tracking-[0.2em] text-muted">{t(sessions ? "sessionsWeekTitle" : "weekTitle")}</p>
          <ul className="grid gap-1.5">
            {week.map((w) => (
              <li key={`${w.from}-${w.to}-${w.runs.join()}`} className="flex items-baseline justify-between gap-3 text-[14px]">
                <span className="font-semibold">
                  {w.runs.map(([a, z]) => (a === z ? dayName(a) : `${dayName(a)}–${dayName(z)}`)).join(", ")}
                </span>
                <span className="num">
                  {w.from}–{w.to}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[12px] text-muted">{t("inTimezone", { tz: allSlots[0].timezone })}</p>
        </div>
      ) : null}
      {slots.length === 0 ? (
        <div className="rounded-lg border border-hairline p-4">
          <p className="text-sm text-muted">{t(sessions ? "sessionsEmpty" : "empty")}</p>
          {sellerCompanyId ? (
            <div className="mt-3">
              <MessageStoreButton
                companyId={sellerCompanyId}
                locale={locale}
                signedIn={Boolean(userId)}
                threadId={sellerThreadId}
                isMember={isSellerMember}
                primary={false}
              />
            </div>
          ) : null}
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {slots.map((slot) => {
            const when = formatSlotTime(slot, locale);
            const mySeat = waitOf.get(slot.id) ?? null;
            const cancelPassed = isLateCancel(slot, slot.cancelCutoffHours, new Date());
            // Правило очереди одно (`waitlistAllowed`) на экран и на действие: вторая
            // копия в браузере разошлась бы с первой (прецедент BF).
            const wait = waitlistAllowed(
              { status: "SCHEDULED", startsAt: slot.startsAt, capacity: slot.capacity, bookedSeats: (slot.capacity ?? 0) - (slot.seatsLeft ?? 0) },
              {
                now: new Date(),
                alreadyBooked: booked.has(slot.id),
                alreadyWaiting: Boolean(mySeat),
                userEntries: waitCount,
                slotEntries: slot.waiting,
              },
            );
            const blocked = !userId
              ? "sign_in"
              : booked.has(slot.id)
                ? "already_booked"
                : slot.seatsLeft !== null && slot.seatsLeft <= 0
                  ? "slot_full"
                  : futureCount >= MAX_USER_FUTURE_BOOKINGS
                    ? "too_many"
                    : null;
            return (
              <li key={slot.id} className="rounded-[18px] border border-hairline bg-card p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="num text-[15px] font-semibold">
                    {when.day} · {when.time}
                  </p>
                  <p className="num text-sm">
                    {slot.price} {slot.currency}
                  </p>
                </div>
                <p className="text-[12px] text-muted mt-1">{t("inTimezone", { tz: slot.timezone })}</p>
                <p className="text-sm mt-2">
                  {slot.online ? (
                    t("online")
                  ) : slot.pointId ? (
                    <Link href={`/${locale}/crypto-map?point=${slot.pointId}`} className="text-accent">
                      {slot.placeName}
                      {slot.placeCity ? ` · ${slot.placeCity}` : ""}
                    </Link>
                  ) : (
                    (slot.placeName ?? "—")
                  )}
                </p>
                {/* Онлайн live (слайс DZ): платформа и правило раскрытия названы публично,
                    а самой ссылки здесь нет — она есть сама услуга, и записавшийся берёт
                    её в своём кабинете. */}
                {slot.live ? (
                  <p className="text-[12.5px] text-muted mt-1">
                    {slot.live.platformLabel ? `${slot.live.platformLabel} · ` : ""}
                    {slot.live.hasUrl
                      ? t("live.publicHint", { min: slot.live.opensMin })
                      : t("live.publicNoLink")}
                  </p>
                ) : null}
                <p className="text-[13px] text-muted mt-1">
                  <Link href={`/${locale}/companies/${slot.companyId}`} className="hover:text-foreground">
                    {slot.companyName}
                  </Link>
                  {slot.instructorName ? (
                    <>
                      {" · "}
                      {slot.instructorUsername ? (
                        <Link href={`/${locale}/pro/${slot.instructorUsername}`} className="text-accent">
                          {slot.instructorName}
                        </Link>
                      ) : (
                        slot.instructorName
                      )}
                    </>
                  ) : null}
                </p>
                {slot.note ? <p className="text-[13px] mt-2 whitespace-pre-line">{slot.note}</p> : null}
                {sessions ? null : <p className="num text-[13px] mt-2">
                  {slot.seatsLeft === null
                    ? t("seatsAny")
                    : slot.seatsLeft > 0
                      ? t("seatsLeft", { left: slot.seatsLeft, capacity: slot.capacity ?? 0 })
                      : t("seatsNone")}
                </p>}
                {/* Срок отмены (слайс EA) — **до** записи: срок, о котором узнаёшь при
                    отмене, сроком не является. Штрафа числом мы не считаем и не
                    показываем: платежа по позиции нет ни одного (решения CK, BD). */}
                {slot.cancelCutoffHours ? (
                  <p className="text-[12px] text-muted mt-1">
                    {/* Найдено живым прогоном: у занятия, до начала которого осталось
                        меньше срока, «бесплатная отмена до <вчера>» читается как обещание
                        на прошедший час. Бесплатной отмены тут нет вовсе, и так и сказано. */}
                    {cancelPassed
                      ? t("cancelNoFree", { hours: slot.cancelCutoffHours })
                      : t("cancelBy", {
                          hours: slot.cancelCutoffHours,
                          at: freeUntilLabel(cancelCutoffAt(slot, slot.cancelCutoffHours), slot.timezone, locale),
                        })}
                  </p>
                ) : null}
                {/* Обещание продавца при отмене **с его стороны** (ТЗ WPP 12.6, слайс
                    EJ): человек читает его до записи, а не узнаёт в день отмены. */}
                {slot.providerCancelTerms ? (
                  <p className="text-[12px] mt-1 whitespace-pre-line text-muted">
                    {t("providerCancel.line", { terms: slot.providerCancelTerms })}
                  </p>
                ) : null}
                {slot.cancelPolicy ? (
                  <p className="text-[12px] mt-1 whitespace-pre-line">{slot.cancelPolicy}</p>
                ) : null}
                {slot.waiting > 0 ? (
                  <p className="text-[12px] text-muted mt-1">{t("waitlist.queue", { count: slot.waiting })}</p>
                ) : null}
                <div className="mt-3">
                  {blocked === "sign_in" ? (
                    <Link
                      href={`/${locale}/login?next=/${locale}/product/${slug}`}
                      className="text-sm text-accent"
                    >
                      {t("book.blocked.sign_in")}
                    </Link>
                  ) : (
                    <BookSlotButton
                      slotId={slot.id}
                      locale={locale}
                      disabledReason={blocked}
                      passes={passOptions}
                      canShareName={canShareName}
                      canPayOnline={slot.canPayOnline}
                      canPayCash={slot.canPayCash}
                      priceLabel={`${slot.price} ${slot.currency}`}
                      spans={slot.spans.map((o) => ({
                        n: o.n,
                        label: t("book.span.option", { count: o.n, until: hourLabel(o.endsAt, slot.timezone, locale) }),
                        priceLabel: `${o.price} ${slot.currency}`,
                      }))}
                    />
                  )}
                </div>
                {/* Лист ожидания (слайс EA). Моя строка очереди сильнее кнопки: если я уже
                    стою — вижу место в очереди, а при живом приглашении — кнопку «занять
                    место». Своё место в очереди считает `queuePosition`: обещанное кому-то
                    место занимает первую позицию, иначе второй читал бы «вы первый». */}
                {userId && mySeat ? (
                  <div className="mt-3 rounded-[14px] border border-hairline p-3">
                    <p className="text-[12.5px] font-semibold">
                      {mySeat.status === "OFFERED" && mySeat.holdUntil
                        ? t("waitlist.offered", {
                            until: freeUntilLabel(mySeat.holdUntil, slot.timezone, locale),
                          })
                        : t("waitlist.position", {
                            position: queuePosition(mySeat.slot.waitlist, mySeat.id) ?? 1,
                          })}
                    </p>
                    <div className="mt-2">
                      <WaitlistEntryActions
                        entryId={mySeat.id}
                        offered={mySeat.status === "OFFERED"}
                        locale={locale}
                      />
                    </div>
                  </div>
                ) : userId && wait.ok ? (
                  <div className="mt-3">
                    <WaitlistButton slotId={slot.id} />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {more > 0 ? <p className="text-[12px] text-muted mt-3">{t("more", { count: more })}</p> : null}
      {/* Денег тут нет, и это сказано прямо: место занимается, платит человек у продавца. */}
      <p className="text-[12px] text-muted mt-3">{t("payNote")}</p>
    </>
  );
}
